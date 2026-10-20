import { prisma } from '@/lib/prisma'
import { NextResponse } from 'next/server'
import { requireReader, requireRole } from '@/lib/auth'

export async function GET() {
  const denied = await requireReader()
  if (denied) return denied
  const articles = await prisma.article.findMany({ orderBy: { updatedAt: 'desc' } })
  return NextResponse.json(articles)
}

export async function POST(req: Request) {
  { const { error } = await requireRole('editor'); if (error) return error }
  const body = await req.json() as Record<string, unknown>
  if (typeof body.title !== 'string' || typeof body.content !== 'string') {
    return NextResponse.json({ error: 'title and content are required' }, { status: 400 })
  }
  const article = await prisma.article.create({
    data: {
      title: body.title,
      content: body.content,
      category: typeof body.category === 'string' ? body.category : 'Linux',
      tags: Array.isArray(body.tags) ? body.tags.filter((t): t is string => typeof t === 'string') : [],
    },
  })
  return NextResponse.json(article)
}