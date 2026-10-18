import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { promises as fs } from 'fs'
import { resolveReal, isWritable, cleanRel, topSegment } from '@/lib/docsFs'

export const dynamic = 'force-dynamic'

// POST {path} — create a folder (recursive). Writable only, auth only.
export async function POST(req: NextRequest) {
  { const { error } = await requireRole('editor'); if (error) return error }

  const body = (await req.json().catch(() => null)) as { path?: string } | null
  if (!body || typeof body.path !== 'string') return NextResponse.json({ error: 'bad body' }, { status: 400 })
  if (!isWritable(body.path)) return NextResponse.json({ error: 'read-only location' }, { status: 403 })

  let abs: string
  try {
    abs = await resolveReal(body.path)
  } catch {
    return NextResponse.json({ error: 'bad path' }, { status: 400 })
  }
  try {
    await fs.mkdir(abs, { recursive: true })
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: 'write failed', code: (e as NodeJS.ErrnoException).code ?? null }, { status: 500 })
  }
}

// DELETE ?path= — delete a folder recursively. Writable only, a top-level root cannot be deleted.
export async function DELETE(req: NextRequest) {
  { const { error } = await requireRole('editor'); if (error) return error }

  const rel = req.nextUrl.searchParams.get('path') || ''
  if (!isWritable(rel)) return NextResponse.json({ error: 'read-only location' }, { status: 403 })
  if (cleanRel(rel) === topSegment(rel)) return NextResponse.json({ error: 'cannot delete root' }, { status: 400 })

  let abs: string
  try {
    abs = await resolveReal(rel)
  } catch {
    return NextResponse.json({ error: 'bad path' }, { status: 400 })
  }
  try {
    const st = await fs.stat(abs)
    if (!st.isDirectory()) return NextResponse.json({ error: 'not a dir' }, { status: 400 })
    await fs.rm(abs, { recursive: true, force: true })
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
