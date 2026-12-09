import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { loadInventory } from '@/lib/inventory'
import { spawn } from 'child_process'
import { logger } from '@/lib/logger'
import { sshArgs, sshDestination, sshRun, hostShutdownEnabled } from '@/lib/ssh'

// POST /api/host/shutdown — powers the host off, or restarts it (body.action)
// with the SSH key /host-shutdown-key/id_ed25519 (bind mount). The key is authorised
// on the host with the forced command /usr/local/bin/cc-host-cmd (allowlist:
// cc-ping, cc-shutdown, cc-reboot). No other command is possible.
//
// Checks:
//   1. NextAuth session — logged-in users only
//   2. body.confirm === 'SHUTDOWN pve' — the exact phrase
//   3. Header x-cc-danger: yes
//
// Response — text/event-stream, live stdout/stderr of cc-shutdown / cc-reboot,
// the client shows it line by line in a modal. The final `done` event carries the exit code.
//
// GET /api/host/shutdown — dry ping (cc-ping) to check the link is alive.

// The phrase names what is about to happen: nobody types "REBOOT pve" while meaning to power it off.
const phrase = (action: PowerAction) => `${action === 'reboot' ? 'REBOOT' : 'SHUTDOWN'} ${loadInventory().host.name}`
type PowerAction = 'poweroff' | 'reboot'
const hostCommand = (action: PowerAction) => (action === 'reboot' ? 'cc-reboot' : 'cc-shutdown')

async function requireSession() {
  if (!hostShutdownEnabled()) return { error: NextResponse.json({ error: 'host shutdown is not enabled on this install' }, { status: 404 }) }
  // host shutdown — admin only
  const { session, error } = await requireRole('admin')
  if (error) return { error }
  return { user: (session.user?.name ?? 'admin') as string }
}

// GET → cc-ping (checks the SSH link works, no risk)
export async function GET() {
  const auth = await requireSession()
  if ('error' in auth) return auth.error
  const r = await sshRun('host', 'cc-ping')
  return NextResponse.json({ ok: r.ok, code: r.code, stdout: r.stdout.trim(), stderr: r.stderr.trim() }, { status: r.ok ? 200 : 502 })
}

// POST → cc-shutdown or cc-reboot on the host, for real. Logs are streamed as SSE.
export async function POST(req: NextRequest) {
  const auth = await requireSession()
  if ('error' in auth) return auth.error

  const danger = req.headers.get('x-cc-danger')
  if (danger !== 'yes') {
    return NextResponse.json({ error: 'missing x-cc-danger header' }, { status: 400 })
  }

  let body: { confirm?: string; action?: string } = {}
  try { body = await req.json() } catch {}
  const action: PowerAction = body.action === 'reboot' ? 'reboot' : 'poweroff'
  if (body.confirm !== phrase(action)) {
    return NextResponse.json({
      error: 'confirmation phrase mismatch',
      hint:  `body.confirm must equal "${phrase(action)}" verbatim`,
    }, { status: 400 })
  }

  logger.warn({
    audit: 'host-shutdown',
    user:   auth.user,
    target: loadInventory().host.name,
  }, 'host shutdown triggered')

  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // the browser may be gone (the host is going down) — a write to a closed stream must not throw
      const emit = (event: string, data: object) => {
        try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)) } catch { /* client gone */ }
      }

      emit('log', { stream: 'sys', line: `[cc-app] SSH → ${sshDestination('host')} ${hostCommand(action)}` })

      const ssh = spawn('ssh', sshArgs('host', hostCommand(action)))

      // Split chunks into lines so the client shows them line by line.
      const linebuf = { out: '', err: '' }
      const flushLines = (which: 'out' | 'err', chunk: string) => {
        linebuf[which] += chunk
        let idx: number
        while ((idx = linebuf[which].indexOf('\n')) >= 0) {
          const line = linebuf[which].slice(0, idx).replace(/\r$/, '')
          linebuf[which] = linebuf[which].slice(idx + 1)
          if (line.length > 0) emit('log', { stream: which === 'out' ? 'stdout' : 'stderr', line })
        }
      }

      ssh.stdout.on('data', d => flushLines('out', d.toString()))
      ssh.stderr.on('data', d => flushLines('err', d.toString()))

      ssh.on('close', code => {
        // Final remainder without \n.
        if (linebuf.out) emit('log', { stream: 'stdout', line: linebuf.out })
        if (linebuf.err) emit('log', { stream: 'stderr', line: linebuf.err })
        emit('done', {
          ok: code === 0,
          code,
          triggeredBy: auth.user,
          note: code === 0
            ? 'Proxmox host is shutting down. Web UI will become unreachable shortly.'
            : `${hostCommand(action)} exited non-zero. Check stderr above.`,
        })
        try { controller.close() } catch { /* client gone */ }
      })
      ssh.on('error', e => {
        emit('done', { ok: false, code: -1, error: e.message })
        try { controller.close() } catch { /* client gone */ }
      })
    },
  })

  return new Response(stream, {
    headers: {
      'Content-Type':       'text/event-stream; charset=utf-8',
      'Cache-Control':      'no-cache, no-transform',
      'X-Accel-Buffering':  'no',   // nginx: do not buffer, send immediately
      'Connection':         'keep-alive',
    },
  })
}
