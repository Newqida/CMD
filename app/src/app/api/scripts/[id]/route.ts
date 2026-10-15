import { prisma } from '@/lib/prisma'
import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'

// Per-script endpoints: GET — любой вошедший, PATCH/DELETE — только admin (скрипт исполняется на CMD).

export const dynamic = 'force-dynamic'

interface Params { params: { id: string } }

export async function GET(_req: NextRequest, { params }: Params) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const script = await prisma.script.findUnique({ where: { id } })
  if (!script) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json(script)
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { error } = await requireRole('admin')
  if (error) return error

  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })

  const body = await req.json() as Partial<{
    title: string; description: string; language: string; content: string; tags: string[]
  }>
  const data: typeof body = {}
  if (typeof body.title       === 'string') data.title       = body.title
  if (typeof body.description === 'string') data.description = body.description
  if (typeof body.language    === 'string') data.language    = body.language
  if (typeof body.content     === 'string') data.content     = body.content
  if (Array.isArray(body.tags))             data.tags        = body.tags

  const script = await prisma.script.update({ where: { id }, data })
  return NextResponse.json(script)
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { error } = await requireRole('admin')
  if (error) return error

  const id = parseInt(params.id)
  if (Number.isNaN(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  await prisma.script.delete({ where: { id } })
  return NextResponse.json({ ok: true })
}
