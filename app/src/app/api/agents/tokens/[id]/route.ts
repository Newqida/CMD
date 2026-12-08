import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { revokeEnrolToken } from '@/lib/agents'

// DELETE /api/agents/tokens/<id> — an enrolment token nobody should use any more. Admin.
export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  const done = await revokeEnrolToken(id)
  if (!done) return NextResponse.json({ error: 'not found or already revoked' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
