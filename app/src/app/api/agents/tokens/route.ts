import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { createEnrolToken, listEnrolTokens, MAX_HOURS, MAX_USES } from '@/lib/agents'
import { logger } from '@/lib/logger'
import { adminScope, requireSiteControl, requireUnlimited } from '@/lib/accessAdmin'

// GET  /api/agents/tokens — enrolment tokens without their secret: what for, how many servers left, when they run out.
// POST /api/agents/tokens {label?, site?, siteId?, collector?, power?, maxUses?, hours?} — create one. The secret comes
//      back ONCE, in this answer. siteId says which site the servers that use it belong to, and collector
//      makes the agent a collector: it may then also report machines of its site that cannot report
//      themselves. That is a power, so only an admin who controls the site may hand it out. power goes one
//      step further: the collector may also switch that site's iron off and on (lib/powerTasks.ts), and
//      only an admin nobody has limited may grant it.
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
  const body = await req.json().catch(() => ({})) as { label?: unknown; site?: unknown; siteId?: unknown; collector?: unknown; power?: unknown; maxUses?: unknown; hours?: unknown }
  const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= max ? v : undefined)
  if (body.maxUses !== undefined && num(body.maxUses, MAX_USES) === undefined) {
    return NextResponse.json({ error: `maxUses: 1…${MAX_USES}` }, { status: 400 })
  }
  if (body.hours !== undefined && num(body.hours, MAX_HOURS) === undefined) {
    return NextResponse.json({ error: `hours: 1…${MAX_HOURS}` }, { status: 400 })
  }
  if (body.collector !== undefined && typeof body.collector !== 'boolean') {
    return NextResponse.json({ error: 'collector: true or false' }, { status: 400 })
  }
  if (body.power !== undefined && typeof body.power !== 'boolean') {
    return NextResponse.json({ error: 'power: true or false' }, { status: 400 })
  }
  if (body.power === true && body.collector !== true) {
    return NextResponse.json({ error: 'power is for a collector invitation' }, { status: 400 })
  }
  if (body.power === true) {
    // the right to stop a machine spans more than one site's day-to-day running
    const unlimited = requireUnlimited(await adminScope(session.user.id))
    if (unlimited) return unlimited
  }
  const str = (v: unknown) => (typeof v === 'string' && v.length <= 64 ? v : undefined)
  // an invitation for a site this admin does not control would hand them servers they may not touch
  const siteId = body.siteId === undefined || body.siteId === null ? null : Number(body.siteId)
  if (siteId !== null && !Number.isSafeInteger(siteId)) return NextResponse.json({ error: 'bad siteId' }, { status: 400 })
  if (siteId !== null) {
    const denied = requireSiteControl(await adminScope(session.user.id), siteId)
    if (denied) return denied
  }
  const created = await createEnrolToken({
    label: str(body.label),
    site: str(body.site),
    siteId,
    collector: body.collector === true,
    power: body.power === true,
    maxUses: num(body.maxUses, MAX_USES),
    hours: num(body.hours, MAX_HOURS),
    createdBy: session.user.name ?? session.user.id,
  })
  logger.info(
    { audit: 'agent-enrol-token', id: created.id, collector: body.collector === true, power: body.power === true, by: session.user.name },
    'enrolment token created',
  )
  // the only time the secret is shown — it is stored as a hash
  return NextResponse.json(created, { status: 201 })
}
