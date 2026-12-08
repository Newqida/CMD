import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { createEnrolToken, listEnrolTokens, MAX_HOURS, MAX_USES } from '@/lib/agents'
import { logger } from '@/lib/logger'

// GET  /api/agents/tokens — enrolment tokens without their secret: what for, how many servers left, when they run out.
// POST /api/agents/tokens {label?, site?, maxUses?, hours?} — create one. The secret comes back ONCE, in this answer.
// Admin only: a token lets a new server join.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error
  return NextResponse.json({ tokens: await listEnrolTokens() })
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const body = await req.json().catch(() => ({})) as { label?: unknown; site?: unknown; maxUses?: unknown; hours?: unknown }
  const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= max ? v : undefined)
  if (body.maxUses !== undefined && num(body.maxUses, MAX_USES) === undefined) {
    return NextResponse.json({ error: `maxUses: 1…${MAX_USES}` }, { status: 400 })
  }
  if (body.hours !== undefined && num(body.hours, MAX_HOURS) === undefined) {
    return NextResponse.json({ error: `hours: 1…${MAX_HOURS}` }, { status: 400 })
  }
  const str = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : undefined)
  const created = await createEnrolToken({
    label: str(body.label),
    site: str(body.site),
    maxUses: num(body.maxUses, MAX_USES),
    hours: num(body.hours, MAX_HOURS),
    createdBy: session.user.name ?? session.user.id,
  })
  logger.info({ audit: 'agent-enrol-token', id: created.id, by: session.user.name }, 'enrolment token created')
  // the only time the secret is shown — it is stored as a hash
  return NextResponse.json(created, { status: 201 })
}
