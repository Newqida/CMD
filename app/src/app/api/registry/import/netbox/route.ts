import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { importNetbox } from '@/lib/registry/importNetbox'
import { failure } from '../../http'

// POST /api/registry/import/netbox { url, token } — read the registry from NetBox (admin; the token is not stored).
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { error } = await requireRole('admin')
  if (error) return error
  const b = (await req.json().catch(() => ({}))) as { url?: unknown; token?: unknown }
  if (typeof b.url !== 'string' || typeof b.token !== 'string') return NextResponse.json({ error: 'url and token are required' }, { status: 400 })
  try {
    return NextResponse.json(await importNetbox(b.url.trim(), b.token.trim()))
  } catch (err) { return failure(err) }
}
