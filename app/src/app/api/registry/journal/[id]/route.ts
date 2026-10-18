import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { rollback } from '@/lib/registry/store'
import { failure } from '../../http'

// POST /api/registry/journal/<id> — roll back that registry change (admin).
export const dynamic = 'force-dynamic'

export async function POST(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = Number((await props.params).id)
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'not found' }, { status: 404 })
  try {
    await rollback(id, session.user?.name ?? '?')
    return NextResponse.json({ ok: true })
  } catch (err) { return failure(err) }
}
