import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { importCsv } from '@/lib/registry/importCsv'
import { failure } from '../../http'

// POST /api/registry/import/csv — body: the CSV text (columns of the export), up to 2 MB (editor).
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const text = await req.text()
  if (text.length > 2 * 1024 * 1024) return NextResponse.json({ error: 'the file is larger than 2 MB' }, { status: 413 })
  try {
    return NextResponse.json(await importCsv(text, session.user?.name ?? '?'))
  } catch (err) { return failure(err) }
}
