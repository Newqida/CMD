import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import { requireRole } from '@/lib/auth'
import { BUILTIN, TEMPLATES } from '@/lib/devices'
import { cleanLayout } from '@/lib/face/types'
import { forgetSiteTemplates, siteTemplates } from '@/lib/siteTemplates'
import { logger } from '@/lib/logger'

// The template editor saves a drawn panel layout here: data/templates/<id>.json gets the whole template with its
// `layout` (a built-in template is copied, the copy wins over it). DELETE drops a copy the editor made, so the
// standard layout comes back. Admin only — every save is in the audit log.
export const dynamic = 'force-dynamic'

const DIR = process.env.DEVICE_TEMPLATES_DIR || '/data/templates'
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/
const fileOf = (id: string) => path.join(DIR, `${id}.json`)

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  siteTemplates()
  const tpl = TEMPLATES[id]
  if (!ID_RE.test(id) || !tpl) return NextResponse.json({ error: 'unknown template' }, { status: 404 })
  const body = await req.json().catch(() => null) as { layout?: unknown; units?: unknown } | null
  const layout = cleanLayout(body?.layout)
  if (!layout) return NextResponse.json({ error: 'layout: front or rear elements expected' }, { status: 400 })
  // the editor may also make the device taller or shorter (its height in rack units)
  const units = typeof body?.units === 'number' && body.units >= 1 && body.units <= 12 ? Math.round(body.units * 2) / 2 : undefined
  const out = { ...tpl, ...(units ? { units } : {}), layout, origin: 'editor' }
  try {
    await fs.writeFile(fileOf(id), JSON.stringify(out, null, 2) + '\n', { mode: 0o644 })
  } catch (e) {
    logger.error({ id, err: (e as Error).message }, 'template layout not saved')
    return NextResponse.json({ error: 'cannot write the template file' }, { status: 500 })
  }
  TEMPLATES[id] = out
  forgetSiteTemplates()
  logger.info({ audit: 'template-layout', id, user: session.user?.name, front: layout.front.length, rear: layout.rear.length }, 'template layout saved')
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  if (!ID_RE.test(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  try {
    const cur = JSON.parse(await fs.readFile(fileOf(id), 'utf8')) as { origin?: string }
    if (cur.origin !== 'editor') return NextResponse.json({ error: 'this site template was not made by the editor' }, { status: 409 })
    await fs.unlink(fileOf(id))
  } catch {
    return NextResponse.json({ error: 'no saved layout' }, { status: 404 })
  }
  if (BUILTIN[id]) TEMPLATES[id] = BUILTIN[id]; else delete TEMPLATES[id]
  forgetSiteTemplates()
  logger.info({ audit: 'template-layout', id, user: session.user?.name }, 'template layout reset')
  return NextResponse.json({ ok: true })
}
