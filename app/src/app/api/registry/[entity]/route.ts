import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { parseFields } from '@/lib/registry/fields'
import { createRecord, listRecords } from '@/lib/registry/store'
import { accessOf } from '@/lib/access'
import { visibleRows, mayChange } from '@/lib/registry/accessFilter'
import { entityOf, failure } from '../http'

// GET /api/registry/<entity>[?deviceId=&rackId=&locationId=] — list (viewer); POST — create (editor).
// Entities: location, rack, device, interface, component, cable (lib/registry/fields.ts).
export const dynamic = 'force-dynamic'

const FILTERS = ['deviceId', 'rackId', 'locationId', 'parentId'] as const

export async function GET(req: Request, props: { params: Promise<{ entity: string }> }) {
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const e = entityOf((await props.params).entity)
  if (!e) return NextResponse.json({ error: 'unknown entity' }, { status: 404 })
  const q = new URL(req.url).searchParams
  const where: Record<string, number> = {}
  for (const k of FILTERS) {
    const v = q.get(k)
    if (v !== null && /^\d+$/.test(v)) where[k] = Number(v)
  }
  try {
    // a person limited to some sites or devices gets only their own rows, whatever they ask for
    const access = await accessOf(session.user?.id ?? '')
    return NextResponse.json(await visibleRows(access, e, await listRecords(e, where)))
  } catch (err) { return failure(err) }
}

export async function POST(req: Request, props: { params: Promise<{ entity: string }> }) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const e = entityOf((await props.params).entity)
  if (!e) return NextResponse.json({ error: 'unknown entity' }, { status: 404 })
  const parsed = parseFields(e, (await req.json().catch(() => ({}))) as Record<string, unknown>, false)
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (e === 'device') parsed.data.createdBy = session.user?.name ?? null
  // creating something inside a site nobody gave this person control of is refused
  const access = await accessOf(session.user?.id ?? '')
  if (!(await mayChange(access, e, parsed.data))) return NextResponse.json({ error: 'not allowed here' }, { status: 403 })
  try {
    return NextResponse.json(await createRecord(e, parsed.data, session.user?.name ?? '?'), { status: 201 })
  } catch (err) { return failure(err) }
}
