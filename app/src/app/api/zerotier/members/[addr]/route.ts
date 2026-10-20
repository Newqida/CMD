import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { put } from '@/lib/collect/store'
import { changeMember, collectZerotier, NODE_ID } from '@/modules/zerotier/collect'

// POST   /api/zerotier/members/<addr> {authorized?, name?} — admin. Authorize, deauthorize, rename; an unknown
//        address is added (pre-authorized) — the device then joins without waiting for approval.
// DELETE /api/zerotier/members/<addr> — admin. Removes the member from the network.
// After a change the VPN snapshot is re-read at once, so the tab does not wait for the next slow tick.

async function refresh() {
  try { put('slow.zerotier', await collectZerotier()) } catch { /* the next tick will retry */ }
}

async function handle(addr: string, change: Parameters<typeof changeMember>[1], user: string) {
  if (!NODE_ID.test(addr)) return NextResponse.json({ error: 'member address must be 10 hex digits' }, { status: 400 })
  try {
    await changeMember(addr, change)
  } catch (e) {
    const error = (e as Error).message
    logger.warn({ audit: 'zerotier-member', user, addr, change, error }, 'zerotier member change failed')
    return NextResponse.json({ error }, { status: error === 'not configured' ? 503 : 502 })
  }
  logger.warn({ audit: 'zerotier-member', user, addr, change }, 'zerotier member changed')
  await refresh()
  return NextResponse.json({ ok: true })
}

export async function POST(req: Request, props: { params: Promise<{ addr: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { addr } = await props.params
  let body: { authorized?: unknown; name?: unknown }
  try { body = await req.json() } catch { return NextResponse.json({ error: 'invalid JSON' }, { status: 400 }) }
  const change: { authorized?: boolean; name?: string } = {}
  if (body.authorized !== undefined) {
    if (typeof body.authorized !== 'boolean') return NextResponse.json({ error: 'authorized must be boolean' }, { status: 400 })
    change.authorized = body.authorized
  }
  if (body.name !== undefined) {
    if (typeof body.name !== 'string' || body.name.length > 64) return NextResponse.json({ error: 'name: up to 64 characters' }, { status: 400 })
    change.name = body.name.trim()
  }
  if (change.authorized === undefined && change.name === undefined) return NextResponse.json({ error: 'nothing to change' }, { status: 400 })
  return handle(addr, change, session.user?.name ?? '?')
}

export async function DELETE(_req: Request, props: { params: Promise<{ addr: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { addr } = await props.params
  return handle(addr, 'remove', session.user?.name ?? '?')
}
