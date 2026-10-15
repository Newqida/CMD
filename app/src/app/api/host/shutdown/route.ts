import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { loadInventory } from '@/lib/inventory'
import { spawn } from 'child_process'
import { logger } from '@/lib/logger'

// POST /api/host/shutdown — triggers /usr/local/bin/zfs-off on the Proxmox host
// with the SSH key /host-shutdown-key/id_ed25519 (bind mount). The key is authorised
// on the host with the forced command /usr/local/bin/cc-host-cmd (allowlist:
// cc-ping, cc-shutdown). No other command is possible.
//
// Checks:
//   1. NextAuth session — logged-in users only
//   2. body.confirm === 'SHUTDOWN pve' — the exact phrase
//   3. Header x-cc-danger: yes
//
// Response — text/event-stream, live stdout/stderr of cc-shutdown → zfs-off,
// the client shows it line by line in a modal. The final `done` event carries the exit code.
//
// GET /api/host/shutdown — dry ping (cc-ping) to check the link is alive.

const hostSsh = () => `root@${loadInventory().host.ip}`
const phrase = () => `SHUTDOWN ${loadInventory().host.name}`
const KEY_PATH  = '/host-shutdown-key/id_ed25519'
const SSH_OPTS  = [
  '-i', KEY_PATH,
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'UserKnownHostsFile=/dev/null',
  '-o', 'ConnectTimeout=5',
  '-o', 'BatchMode=yes',
]

async function requireSession() {
  // host shutdown — admin only
  const { session, error } = await requireRole('admin')
  if (error) return { error }
  return { user: (session.user?.name ?? 'admin') as string }
}

// GET → cc-ping (checks the SSH link works, no risk)
export async function GET() {
  const auth = await requireSession()
  if ('error' in auth) return auth.error
  return new Promise<NextResponse>((resolve) => {
    const ssh = spawn('ssh', [...SSH_OPTS, hostSsh(), 'cc-ping'])
    let out = ''
    let err = ''
    ssh.stdout.on('data', d => { out += d.toString() })
    ssh.stderr.on('data', d => { err += d.toString() })
    ssh.on('close', code => {
      resolve(NextResponse.json({
        ok: code === 0,
        code,
        stdout: out.trim(),
        stderr: err.trim(),
      }, { status: code === 0 ? 200 : 502 }))
    })
    ssh.on('error', e => {
      resolve(NextResponse.json({ ok: false, error: e.message }, { status: 502 }))
    })
  })
}

// POST → cc-shutdown (real zfs-off, irreversible). Logs are streamed as SSE.
export async function POST(req: NextRequest) {
  const auth = await requireSession()
  if ('error' in auth) return auth.error

  const danger = req.headers.get('x-cc-danger')
  if (danger !== 'yes') {
    return NextResponse.json({ error: 'missing x-cc-danger header' }, { status: 400 })
  }

  let body: { confirm?: string } = {}
  try { body = await req.json() } catch {}
  if (body.confirm !== phrase()) {
    return NextResponse.json({
      error: 'confirmation phrase mismatch',
      hint:  `body.confirm must equal "${phrase()}" verbatim`,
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
      const emit = (event: string, data: object) => {
        controller.enqueue(encoder.encode(
          `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
        ))
      }

      emit('log', { stream: 'sys', line: `[cc-app] SSH → ${hostSsh()} cc-shutdown` })

      const ssh = spawn('ssh', [...SSH_OPTS, hostSsh(), 'cc-shutdown'])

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
            : 'cc-shutdown exited non-zero. Check stderr above.',
        })
        controller.close()
      })
      ssh.on('error', e => {
        emit('done', { ok: false, code: -1, error: e.message })
        controller.close()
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
