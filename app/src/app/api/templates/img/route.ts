import { NextRequest, NextResponse } from 'next/server'
import fs from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'

// Pictures the template editor puts on a panel in place of a drawn part: POST uploads one PNG, and
// /api/templates/img/<id> serves it back. Files live next to the site templates, in data/templates/img.
export const dynamic = 'force-dynamic'

const DIR = path.join(process.env.DEVICE_TEMPLATES_DIR || '/data/templates', 'img')
const MAX = 512 * 1024
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const form = await req.formData().catch(() => null)
  const file = form?.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: 'file expected' }, { status: 400 })
  if (file.size > MAX) return NextResponse.json({ error: 'the picture must be under 512 kB' }, { status: 413 })
  const buf = Buffer.from(await file.arrayBuffer())
  if (!buf.subarray(0, 8).equals(PNG)) return NextResponse.json({ error: 'only PNG is accepted' }, { status: 415 })
  const id = crypto.randomBytes(8).toString('hex')
  try {
    await fs.mkdir(DIR, { recursive: true })
    await fs.writeFile(path.join(DIR, `${id}.png`), buf, { mode: 0o644 })
  } catch (e) {
    logger.error({ err: (e as Error).message }, 'template picture not saved')
    return NextResponse.json({ error: 'cannot write the picture' }, { status: 500 })
  }
  logger.info({ audit: 'template-image', id, user: session.user?.name, bytes: buf.length }, 'template picture saved')
  return NextResponse.json({ id })
}
