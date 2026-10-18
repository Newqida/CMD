import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { journalPage } from '@/lib/registry/store'
import { failure } from '../http'

// GET /api/registry/journal?limit=N — the latest registry changes (viewer).
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const limit = Number(new URL(req.url).searchParams.get('limit') ?? 100)
  try {
    return NextResponse.json(await journalPage(Number.isFinite(limit) && limit > 0 ? limit : 100))
  } catch (err) { return failure(err) }
}
