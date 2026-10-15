import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { buildTree, WIKI_ROOT } from '@/lib/docsFs'

export const dynamic = 'force-dynamic'

export async function GET() {
  { const { error } = await requireRole('viewer'); if (error) return error }
  try {
    const tree = await buildTree('')
    return NextResponse.json({ root: WIKI_ROOT, tree })
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 })
  }
}
