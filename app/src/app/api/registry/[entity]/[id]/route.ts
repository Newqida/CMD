import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { parseFields } from '@/lib/registry/fields'
import { updateRecord, deleteRecord } from '@/lib/registry/store'
import { runDiscovery } from '@/lib/registry/discovery'
import { logger } from '@/lib/logger'
import { accessOf } from '@/lib/access'
import { mayChangeExisting } from '@/lib/registry/accessFilter'
import { entityOf, failure } from '../../http'

// PATCH /api/registry/<entity>/<id> — edit (editor); DELETE — remove (admin). Both go to the journal.
export const dynamic = 'force-dynamic'

async function target(props: { params: Promise<{ entity: string; id: string }> }) {
  const p = await props.params
  const e = entityOf(p.entity), id = /^\d+$/.test(p.id) ? Number(p.id) : NaN
  return e && Number.isSafeInteger(id) ? { e, id } : null
}

export async function PATCH(req: Request, props: { params: Promise<{ entity: string; id: string }> }) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const t = await target(props)
  if (!t) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const parsed = parseFields(t.e, (await req.json().catch(() => ({}))) as Record<string, unknown>, true)
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (Object.keys(parsed.data).length === 0) return NextResponse.json({ error: 'no changes' }, { status: 400 })
  const access = await accessOf(session.user?.id ?? '')
  if (!(await mayChangeExisting(access, t.e, t.id))) return NextResponse.json({ error: 'not allowed here' }, { status: 403 })
  try {
    const row = await updateRecord(t.e, t.id, parsed.data, session.user?.name ?? '?')
    // another model has other ports
    if (t.e === 'device' && parsed.data.templateId) runDiscovery().catch((err: Error) => logger.warn({ err: err.message }, 'registry discovery after a new template failed'))
    return NextResponse.json(row)
  } catch (err) { return failure(err) }
}

export async function DELETE(_req: Request, props: { params: Promise<{ entity: string; id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const t = await target(props)
  if (!t) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const access = await accessOf(session.user?.id ?? '')
  if (!(await mayChangeExisting(access, t.e, t.id))) return NextResponse.json({ error: 'not allowed here' }, { status: 403 })
  try {
    await deleteRecord(t.e, t.id, session.user?.name ?? '?')
    return NextResponse.json({ ok: true })
  } catch (err) { return failure(err) }
}
