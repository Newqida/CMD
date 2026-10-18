import { spawn, type ChildProcess } from 'child_process'

// Streams a child process's output as text/plain to the browser (Backup button, script runs).
// - Writes after the client has gone are dropped: enqueue on a closed stream throws inside an
//   event callback, which is an uncaught exception that can take the whole app down.
// - The child runs in its own process group, so a timeout (or cancel) stops the whole pipeline
//   (e.g. sh → pg_dump), not just the first process.
// - The last line is `[exit: N]` (or `[error: …]`) — the UI shows it.

export interface ProcessStreamOpts {
  timeoutMs: number
  killOnDisconnect: boolean   // false — let it finish when the browser goes away (a backup is short and safe)
  env?: NodeJS.ProcessEnv
  onDone?: () => void         // cleanup, runs once
}

function killGroup(proc: ChildProcess | null) {
  if (!proc?.pid || proc.exitCode !== null) return
  try { process.kill(-proc.pid, 'SIGTERM') } catch { /* already gone */ }
}

export function processStream(cmd: string, args: string[], opts: ProcessStreamOpts): Response {
  let proc: ChildProcess | null = null
  let timer: NodeJS.Timeout | undefined
  let closed = false
  let done = false
  const finish = () => { if (!done) { done = true; clearTimeout(timer); opts.onDone?.() } }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder()
      const write = (s: string) => {
        if (closed) return
        try { controller.enqueue(enc.encode(s)) } catch { closed = true }
      }
      const end = (s: string) => {
        write(s)
        if (!closed) { closed = true; try { controller.close() } catch { /* client gone */ } }
        finish()
      }

      proc = spawn(cmd, args, { env: opts.env ?? process.env, detached: true })
      timer = setTimeout(() => { write(`\n[timeout after ${opts.timeoutMs / 1000}s]`); killGroup(proc) }, opts.timeoutMs)
      proc.stdout?.on('data', (chunk: Buffer) => write(chunk.toString()))
      proc.stderr?.on('data', (chunk: Buffer) => write(chunk.toString()))
      proc.on('close', (code) => end(`\n[exit: ${code ?? '?'}]`))
      proc.on('error', (err) => end(`\n[error: ${err.message}]`))
    },
    cancel() {
      closed = true
      if (opts.killOnDisconnect) killGroup(proc)
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Accel-Buffering': 'no',
      'Cache-Control': 'no-cache',
    },
  })
}
