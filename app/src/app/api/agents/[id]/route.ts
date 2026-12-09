import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { revokeAgent, updateAgent } from '@/lib/agents'

// DELETE /api/agents/<id> — refuse this agent from now on (a lost or decommissioned server). Admin.
// The row stays: the history of the server is worth keeping, and the hostname can enrol again.
export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  const done = await revokeAgent(id, session.user.name ?? session.user.id)
  if (!done) return NextResponse.json({ error: 'not found or already revoked' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

// PATCH /api/agents/<id> — give the server a name of its own, or move it to another location. Admin.
// Everything else about an agent is what the agent itself reports, so nothing else here is editable.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  let body: { name?: unknown; site?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'expected a JSON body' }, { status: 400 })
  }
  const patch: { name?: string | null; site?: string | null } = {}
  for (const key of ['name', 'site'] as const) {
    const v = body[key]
    if (v === undefined) continue
    if (v !== null && typeof v !== 'string') return NextResponse.json({ error: `${key} must be a string` }, { status: 400 })
    if (typeof v === 'string' && v.length > 80) return NextResponse.json({ error: `${key} is too long` }, { status: 400 })
    patch[key] = v
  }
  const done = await updateAgent(id, patch)
  if (!done) return NextResponse.json({ error: 'not found or nothing to change' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
