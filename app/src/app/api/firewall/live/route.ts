import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runFirewall } from '@/lib/firewall'
import { moduleOff } from '@/lib/moduleGuard'

// GET /api/firewall/live — raw `iptables -nvL` output for all chains (INPUT/FORWARD/OUTPUT/NAT).
// Admin-only. The client parses it and renders sections.
//
// Does not change state — read only.


async function requireAdmin(): Promise<boolean> {
  const s = await getServerSession(authOptions)
  return s?.user?.role === 'admin'
}

export const dynamic = 'force-dynamic'

export async function GET() {
  const off = moduleOff('firewall')
  if (off) return off
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  const res = await runFirewall('list')
  if (!res.ok) {
    return NextResponse.json({ error: res.stderr || 'ssh failed', code: res.code }, { status: 502 })
  }
  return NextResponse.json({ raw: res.stdout })
}
