import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { revokeAgent } from '@/lib/agents'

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
