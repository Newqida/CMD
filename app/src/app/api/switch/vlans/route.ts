import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { createVlan, deleteVlan } from '@/lib/switchControl'

// POST   /api/switch/vlans {id, name} — admin: create a VLAN on the switch (empty; ports are added to it one by one).
// DELETE /api/switch/vlans?id=N — admin: remove a VLAN (not VLAN 1).
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const body = (await req.json().catch(() => null)) as { id?: unknown; name?: unknown } | null
  const id = Number(body?.id)
  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  const user = session.user?.name ?? '?'
  try {
    await createVlan(id, name)
  } catch (e) {
    const msg = (e as Error).message
    logger.warn({ audit: 'switch-vlan-create', user, id, name, error: msg }, 'vlan create failed')
    return NextResponse.json({ error: msg }, { status: msg === 'not configured' ? 503 : /must|name|exists/.test(msg) ? 400 : 502 })
  }
  logger.warn({ audit: 'switch-vlan-create', user, id, name }, 'vlan created')
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = Number(new URL(req.url).searchParams.get('id'))
  const user = session.user?.name ?? '?'
  try {
    await deleteVlan(id)
  } catch (e) {
    const msg = (e as Error).message
    logger.warn({ audit: 'switch-vlan-delete', user, id, error: msg }, 'vlan delete failed')
    return NextResponse.json({ error: msg }, { status: msg === 'not configured' ? 503 : /cannot/.test(msg) ? 400 : 502 })
  }
  logger.warn({ audit: 'switch-vlan-delete', user, id }, 'vlan deleted')
  return NextResponse.json({ ok: true })
}
