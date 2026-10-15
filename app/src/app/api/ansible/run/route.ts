import { NextRequest } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runPlaybook, isValidPlaybookName } from '@/lib/ansible'

// POST /api/ansible/run?name=<playbook> — admin-only. SSE stream stdout/stderr.
// The body is not read — the playbook name comes from the query string.
// Response: text/event-stream, every line is `data: {json}\n\n`.
//
// The client cancels through `AbortSignal` when closing the EventSource — the reader
// sees `req.signal.aborted` and calls cancel() → SIGTERM for ansible-playbook.

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (session?.user?.name !== ADMIN_USERNAME) {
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

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    start(controller) {
      const handle = runPlaybook(name)
      const send = (kind: 'stdout' | 'stderr' | 'meta', line: string) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify({ kind, line })}\n\n`))
        } catch { /* stream closed */ }
      }

      send('meta', `▶ ansible-playbook ${name}.yml`)

      const decoder = new TextDecoder()
      const forward = (data: Buffer, kind: 'stdout' | 'stderr') => {
        const text = decoder.decode(data, { stream: true })
        for (const line of text.split('\n')) {
          if (line.length) send(kind, line)
        }
      }
      handle.proc.stdout?.on('data', d => forward(d, 'stdout'))
      handle.proc.stderr?.on('data', d => forward(d, 'stderr'))

      handle.proc.on('exit', (code, signal) => {
        send('meta', `✓ exited code=${code ?? 'null'} signal=${signal ?? 'null'}`)
        try { controller.close() } catch { /* already closed */ }
      })
      handle.proc.on('error', (e) => {
        send('stderr', `spawn error: ${e.message}`)
        try { controller.close() } catch { /* already closed */ }
      })

      // Client abort → SIGTERM ansible.
      req.signal.addEventListener('abort', () => {
        send('meta', '× cancelled by client')
        handle.cancel()
      })
    },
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
