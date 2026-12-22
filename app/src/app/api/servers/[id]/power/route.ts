import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { logger } from '@/lib/logger'
import { askPower, powerOf, setAutoOn } from '@/lib/serverPower'
import { POWER_ACTIONS } from '@/lib/sourceTasks'

// GET  /api/servers/<id>/power — is it on, and may it be turned on through its iDRAC / iLO.
// POST /api/servers/<id>/power { action: 'on' | 'off' | 'restart' | 'force' } — asks for it; { autoOn: boolean } — turn it
// on by itself when it is found switched off. Carried out by the collector that reads the controller over the network, so
// it works while the server itself is down (lib/serverPower.ts, agent/bmcpower.go). Admin with control of the site; audited.
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await agentGate((await params).id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  if (!gate.mayControl) return NextResponse.json({ power: null })
  return NextResponse.json({ power: await powerOf(gate.agent.id) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const gate = await agentGate((await params).id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  if (!gate.mayControl) return NextResponse.json({ error: 'you may look at this server but not act on it' }, { status: 403 })
  const body = await req.json().catch(() => null) as { action?: unknown; autoOn?: unknown } | null
  const action = POWER_ACTIONS.find((a) => a === body?.action)
  if (!action && typeof body?.autoOn !== 'boolean') return NextResponse.json({ error: 'expected { action } or { autoOn }' }, { status: 400 })
  const user = session.user?.name ?? session.user?.id ?? 'admin'
  const power = action ? await askPower(gate.agent.id, action, user) : await setAutoOn(gate.agent.id, body?.autoOn === true)
  if (!power) return NextResponse.json({ error: 'the management controller of this server is not among the sources of its site' }, { status: 409 })
  logger.warn({ audit: 'server-power', user, server: gate.agent.hostname, ...(action ? { action } : { autoOn: body?.autoOn }) }, action ? 'server power asked for' : 'turning on by itself switched')
  return NextResponse.json({ power })
}
