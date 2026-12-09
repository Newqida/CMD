import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runFirewall, parseBanlist } from '@/lib/firewall'
import { logger } from '@/lib/logger'
import { moduleOff } from '@/lib/moduleGuard'

// GET  /api/firewall/banlist — {ips: string[]} — parsed banlist.txt (without comments).
// POST /api/firewall/banlist — body {op: 'add'|'remove', ip: string}. Admin-only.
//
// The IP is validated here (IPv4 or CIDR /8-/32) and again in the wrapper on the gateway.
// The wrapper writes its ban list file (BANLIST in /etc/default/cc-firewall-cmd) + iptables -I/-D INPUT DROP.


async function requireAdmin(): Promise<boolean> {
  const s = await getServerSession(authOptions)
  return s?.user?.role === 'admin'
}

// IPv4 (a.b.c.d) with an optional /N mask. Octets 0-255 are not checked here (the wrapper does).
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/

export const dynamic = 'force-dynamic'

export async function GET() {
  const off = moduleOff('firewall')
  if (off) return off
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  const res = await runFirewall('banlist-get')
  if (!res.ok) {
    return NextResponse.json({ error: res.stderr || 'ssh failed', code: res.code }, { status: 502 })
  }
  return NextResponse.json({ ips: parseBanlist(res.stdout) })
}

export async function POST(req: NextRequest) {
  const off = moduleOff('firewall')
  if (off) return off
  const session = await getServerSession(authOptions)
  const user = session?.user?.name
  if (session?.user?.role !== 'admin') {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  let body: unknown
  try { body = await req.json() } catch { return NextResponse.json({ error: 'invalid JSON' }, { status: 400 }) }
  const { op, ip } = body as { op?: string, ip?: string }
  if (!op || !ip) {
    return NextResponse.json({ error: 'op and ip required' }, { status: 400 })
  }
  if (op !== 'add' && op !== 'remove') {
    return NextResponse.json({ error: 'op must be add or remove' }, { status: 400 })
  }
  if (!IP_RE.test(ip)) {
    return NextResponse.json({ error: 'ip must be IPv4 (a.b.c.d) or CIDR (a.b.c.d/N)' }, { status: 400 })
  }
  const sub = op === 'add' ? 'banlist-add' : 'banlist-remove'
  const res = await runFirewall(sub, ip)
  if (!res.ok) {
    logger.warn({ audit: 'firewall-banlist', user, op, ip, code: res.code, stderr: res.stderr }, 'banlist mutation failed')
    return NextResponse.json({ error: res.stderr || 'ssh failed', code: res.code }, { status: 502 })
  }
  logger.info({ audit: 'firewall-banlist', user, op, ip, message: res.stdout.trim() }, 'banlist mutated')
  return NextResponse.json({ ok: true, message: res.stdout.trim() })
}
