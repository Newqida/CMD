import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { promises as fs } from 'fs'
import { resolveReal, isWritable, isTextFile, cleanRel } from '@/lib/docsFs'

export const dynamic = 'force-dynamic'

const MAX_EDIT_BYTES = 2 * 1024 * 1024

// GET ?path= — read a file (text is rendered, binaries are flagged).
export async function GET(req: NextRequest) {
  { const { error } = await requireRole('viewer'); if (error) return error }
  const rel = req.nextUrl.searchParams.get('path') || ''
  let abs: string
  try {
    abs = await resolveReal(rel)
  } catch {
    return NextResponse.json({ error: 'bad path' }, { status: 400 })
  }
  try {
    const st = await fs.stat(abs)
    if (!st.isFile()) return NextResponse.json({ error: 'not a file' }, { status: 400 })
    const name = cleanRel(rel).split('/').pop() || ''
    if (!isTextFile(name) || st.size > MAX_EDIT_BYTES) {
      return NextResponse.json({ binary: true, size: st.size, writable: isWritable(rel), path: cleanRel(rel) })
    }
    const content = await fs.readFile(abs, 'utf8')
    return NextResponse.json({ content, size: st.size, writable: isWritable(rel), path: cleanRel(rel) })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}

// PUT {path, content} — write/create a file. Writable folders only, auth only.
export async function PUT(req: NextRequest) {
  { const { error } = await requireRole('editor'); if (error) return error }

  const body = (await req.json().catch(() => null)) as { path?: string; content?: string } | null
  if (!body || typeof body.path !== 'string' || typeof body.content !== 'string') {
    return NextResponse.json({ error: 'bad body' }, { status: 400 })
  }
  if (!isWritable(body.path)) return NextResponse.json({ error: 'read-only location' }, { status: 403 })

  let abs: string
  try {
    abs = await resolveReal(body.path)
  } catch {
    return NextResponse.json({ error: 'bad path' }, { status: 400 })
  }
  try {
    await fs.mkdir(abs.substring(0, abs.lastIndexOf('/')), { recursive: true })
    await fs.writeFile(abs, body.content, 'utf8')
    return NextResponse.json({ ok: true })
  } catch (e) {
    return NextResponse.json({ error: 'write failed', code: (e as NodeJS.ErrnoException).code ?? null }, { status: 500 })
  }
}

// DELETE ?path= — delete a file. Writable only, auth only.
export async function DELETE(req: NextRequest) {
  { const { error } = await requireRole('editor'); if (error) return error }

  const rel = req.nextUrl.searchParams.get('path') || ''
  if (!isWritable(rel)) return NextResponse.json({ error: 'read-only location' }, { status: 403 })

  let abs: string
  try {
    abs = await resolveReal(rel)
  } catch {
    return NextResponse.json({ error: 'bad path' }, { status: 400 })
  }
  try {
    const st = await fs.stat(abs)
    if (!st.isFile()) return NextResponse.json({ error: 'not a file' }, { status: 400 })
    await fs.unlink(abs)
    return NextResponse.json({ ok: true })
  } catch {
    return NextResponse.json({ error: 'not found' }, { status: 404 })
  }
}
