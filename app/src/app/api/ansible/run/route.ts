import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isValidPlaybookName } from '@/lib/ansible'
import { runnerJob } from '@/lib/runner'
import { startRun, finishRun, exitCodeOf } from '@/lib/scriptRuns'
import { moduleOff } from '@/lib/moduleGuard'

// POST /api/ansible/run?name=<playbook> — admin-only. SSE stream stdout/stderr.
// The body is not read — the playbook name comes from the query string.
// Response: text/event-stream, every line is `data: {json}\n\n`.
//
// The client cancels by closing the request: req.signal aborts the call to cc-runner, which stops ansible-playbook.


export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const off = moduleOff('scripts')
  if (off) return off
  const session = await getServerSession(authOptions)
  if (session?.user?.role !== 'admin') {
    return new Response(JSON.stringify({ error: 'admin only' }), {
      status: 403,
      headers: { 'content-type': 'application/json' },
    })
  }

  const name = new URL(req.url).searchParams.get('name') ?? ''
  if (!isValidPlaybookName(name)) {
    return new Response(JSON.stringify({ error: 'invalid playbook name' }), {
      status: 400,
      headers: { 'content-type': 'application/json' },
    })
  }

  // the playbook runs in cc-runner (no app secrets there); its text output is turned into SSE lines here
  const runId = await startRun('ansible', name, session?.user?.name ?? '?')
  const upstream = await runnerJob({ kind: 'ansible', name }, req.signal)
  if (!upstream.ok || !upstream.body) {
    await finishRun(runId, null, false)
    return new Response(JSON.stringify({ error: await upstream.text() }), { status: 502, headers: { 'content-type': 'application/json' } })
  }

  const encoder = new TextEncoder()
  const reader = upstream.body.getReader()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (kind: 'stdout' | 'stderr' | 'meta', line: string) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ kind, line })}\n\n`))
        } catch { /* stream closed */ }
      }
      const emit = (line: string) => {
        const exit = /^\[exit: (.+)\]$/.exec(line)
        if (exit) send('meta', `✓ exited code=${exit[1]} signal=null`)
        else if (/^\[(error|timeout)/.test(line)) send('stderr', line)
        else if (line.length) send('stdout', line)
      }

      send('meta', `▶ ansible-playbook ${name}.yml`)
      const decoder = new TextDecoder()
      let rest = ''
      let last = ''
      try {
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          const lines = (rest + decoder.decode(value, { stream: true })).split('\n')
          rest = lines.pop() ?? ''
          lines.forEach(emit)
          last = lines.filter(Boolean).pop() ?? last
        }
        emit(rest)
        await finishRun(runId, exitCodeOf(rest || last), false)
      } catch {
        send('meta', '× cancelled by client')
        await finishRun(runId, null, true)
      }
      try { controller.close() } catch { /* already closed */ }
    },
    cancel() { reader.cancel().catch(() => {}) },
  })

  return new Response(stream, {
    headers: {
      'content-type':      'text/event-stream',
      'cache-control':     'no-cache, no-transform',
      'connection':        'keep-alive',
      'x-accel-buffering': 'no', // nginx: disable buffering
    },
  })
}
