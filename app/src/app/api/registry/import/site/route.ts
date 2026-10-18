import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { importSite } from '@/lib/registry/importSite'
import { failure } from '../../http'

// POST /api/registry/import/site — fill an empty registry from site.json and the manual list (editor).
export const dynamic = 'force-dynamic'

export async function POST() {
  const { error } = await requireRole('editor')
  if (error) return error
  try {
    return NextResponse.json(await importSite())
  } catch (err) { return failure(err) }
}
