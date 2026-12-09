import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { moduleOff } from '@/lib/moduleGuard'

export async function GET() {
  const off = moduleOff('scripts')
  if (off) return off
  const { error } = await requireRole('viewer')
  if (error) return error
  const scripts = await prisma.script.findMany({ orderBy: { updatedAt: 'desc' } })
  return NextResponse.json(scripts)
}

// The script is later executed via /api/scripts/run — only an admin may create one; fields are taken from a whitelist.
export async function POST(req: Request) {
  const off = moduleOff('scripts')
  if (off) return off
  const { error } = await requireRole('admin')
  if (error) return error
  const body = await req.json() as Record<string, unknown>
  if (typeof body.title !== 'string' || typeof body.content !== 'string') {
    return NextResponse.json({ error: 'title and content are required' }, { status: 400 })
  }
  const script = await prisma.script.create({
    data: {
      title: body.title,
      content: body.content,
      description: typeof body.description === 'string' ? body.description : undefined,
      language: typeof body.language === 'string' ? body.language : undefined,
      tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string') : undefined,
    },
  })
  return NextResponse.json(script)
}
