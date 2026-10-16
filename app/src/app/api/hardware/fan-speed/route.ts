import { spawn } from 'child_process'
import { NextResponse } from 'next/server'
import { revalidateTag } from 'next/cache'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { loadInventory } from '@/lib/inventory'
import { serverTargets } from '@/lib/servers'

// Server fan speed control (IPMI OEM raw 0x30 0x30 …).
//
// Goes over SSH to the Proxmox host and its LOCAL BMC (/dev/ipmi0), not
// `ipmitool lanplus` to the BMC over the network (the dedicated BMC port may be unplugged).
// Key /host-shutdown-key (cc-app@shutdown),
// forced command /usr/local/bin/cc-host-cmd with an allowlist: cc-fan-auto, cc-fan-manual N (20..100).
//
// Dangerous: too low a speed (<20%) under load → overheating. Below 20% is not allowed
// neither here nor on the host, plus a confirm dialog in the UI.

export const dynamic = 'force-dynamic'

const hostSsh = () => `root@${loadInventory().host.ip}`
const KEY_PATH = '/host-shutdown-key/id_ed25519'
const SSH_OPTS = [
  '-i', KEY_PATH,
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'UserKnownHostsFile=/dev/null',
  '-o', 'ConnectTimeout=5',
  '-o', 'BatchMode=yes',
]

const MIN_PERCENT = 20
const MAX_PERCENT = 100

function runHostCmd(cmd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ssh', [...SSH_OPTS, hostSsh(), cmd], { timeout: 20_000 })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (c: Buffer) => (stdout += c.toString()))
    proc.stderr.on('data', (c: Buffer) => (stderr += c.toString()))
    proc.on('close', code => {
      if (code === 0) resolve(stdout.trim())
      else reject(new Error(stderr.replace(/^Warning: Permanently added.*\n?/m, '').trim() || `ssh exit ${code}`))
    })
    proc.on('error', err => reject(err))
  })
}

// /api/hardware is public in the middleware (sensor reads) — so the role is checked here.
export async function POST(req: Request) {
  { const { error } = await requireRole('admin'); if (error) return error }
  // only when fan control is set up for the host server on the Site page (rack → fanControl)
  if (!serverTargets().some(s => s.isHost && s.fanControl)) {
    return NextResponse.json({ error: 'fan control is not set up for this server (Site → rack → fan control)' }, { status: 409 })
  }
  const session = await getServerSession(authOptions)
  const user = session?.user?.name ?? 'anonymous'
  let body: { action?: string; percent?: number } = {}
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  const action = body.action

  try {
    if (action === 'auto') {
      // Switch to automatic control
      await runHostCmd('cc-fan-auto')
      revalidateTag('hardware')
      logger.info({ audit: 'fan-speed', user, action: 'auto' }, 'fan control → auto')
      return NextResponse.json({ ok: true, mode: 'auto' })
    }

    if (action === 'manual') {
      const percent = Number(body.percent)
      if (!Number.isFinite(percent) || percent < MIN_PERCENT || percent > MAX_PERCENT) {
        return NextResponse.json(
          { error: `percent must be ${MIN_PERCENT}..${MAX_PERCENT}` },
          { status: 400 },
        )
      }
      // The host disables auto mode and sets the speed itself (cc-host-cmd re-checks 20..100)
      await runHostCmd(`cc-fan-manual ${Math.round(percent)}`)
      revalidateTag('hardware')
      logger.warn({ audit: 'fan-speed', user, action: 'manual', percent }, 'fan control → manual')
      return NextResponse.json({ ok: true, mode: 'manual', percent })
    }

    return NextResponse.json({ error: 'action must be "auto" or "manual"' }, { status: 400 })
  } catch (e) {
    logger.error({ audit: 'fan-speed', user, action, error: (e as Error).message }, 'fan-speed failed')
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
