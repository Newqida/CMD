import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { setFans, validFans } from '@/lib/fanControl'
import { logger } from '@/lib/logger'

// POST /api/servers/<id>/fans { on: false } | { on: true, percent: 0 | 20…100 } — the switch of fan control on one
// server and the speed (0 — automatic). It is written down here and carried out by the collector that reads the
// server's iDRAC / iLO / BMC (lib/fanControl.ts, agent/fans.go). Admin with control of that site only; audited.
export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const gate = await agentGate((await params).id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  if (!gate.mayControl) return NextResponse.json({ error: 'you may look at this server but not act on it' }, { status: 403 })
  const ask = validFans(await req.json().catch(() => null))
  if (!ask) return NextResponse.json({ error: 'expected { on: false } or { on: true, percent: 0 or 20..100 }' }, { status: 400 })
  const user = session.user?.name ?? session.user?.id ?? 'admin'
  const fans = await setFans(gate.agent.id, ask, user)
  if (!fans) return NextResponse.json({ error: 'the management controller of this server is not among the sources of its site' }, { status: 409 })
  logger.warn({ audit: 'fan-speed', user, server: gate.agent.hostname, ...ask }, ask.on ? 'fan speed asked for' : 'fan control turned off')
  return NextResponse.json({ fans })
}
