import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { agentDashboard } from '@/lib/agentDashboard'

// GET /api/servers/<id>/platform — one agent's dashboard in the shapes of /platform (lib/agentDashboard.ts),
// plus whether the viewer may start and stop its guests (never those of a host a collector only reads).
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  { const { error } = await requireRole('viewer'); if (error) return error }
  const { id } = await params
  const gate = await agentGate(id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  const dash = await agentDashboard(gate.agent.id, gate.agent.hostname, gate.agent.os, gate.mayControl)
  return NextResponse.json({ ...dash, mayControl: gate.mayControl && !(dash.platform.ok && dash.platform.collector) })
}
