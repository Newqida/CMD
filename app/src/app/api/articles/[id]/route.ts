import { prisma } from '@/lib/prisma'
import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireReader, requireRole } from '@/lib/auth'

// Per-article endpoints: GET (any live session or demo), PATCH/DELETE (editor).
// Not behind a user proxy — /api/* is already covered by the NextAuth proxy (src/proxy.ts).

export const dynamic = 'force-dynamic'

interface Params { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, props: Params) {
  const denied = await requireReader()
  if (denied) return denied
  const params = await props.params
  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const article = await prisma.article.findUnique({ where: { id } })
  if (!article) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json(article)
}

export async function PATCH(req: NextRequest, props: Params) {
  const params = await props.params
  { const { error } = await requireRole('editor'); if (error) return error }

  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })

  const body = await req.json() as Partial<{
    title: string; category: string; content: string; tags: string[]
  }>
  // Field whitelist — otherwise a client could PATCH createdAt/id/etc.
  const data: typeof body = {}
  if (typeof body.title    === 'string') data.title    = body.title
  if (typeof body.category === 'string') data.category = body.category
  if (typeof body.content  === 'string') data.content  = body.content
  if (Array.isArray(body.tags))          data.tags     = body.tags

  const article = await prisma.article.update({ where: { id }, data })
  return NextResponse.json(article)
}

export async function DELETE(_req: NextRequest, props: Params) {
  const params = await props.params
  { const { error } = await requireRole('editor'); if (error) return error }

  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  await prisma.article.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
