import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl, requireUnlimited } from '@/lib/accessAdmin'
import { updateSite, deleteSite } from '@/lib/sites'

export const dynamic = 'force-dynamic'

const idOf = (v: string): number | null => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  // renaming a site is part of running it, so controlling that site is enough
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), id)
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as
    { name?: unknown; notes?: unknown; clientId?: unknown } | null
  if (!body) return NextResponse.json({ error: 'bad body' }, { status: 400 })
  // whose site this is spans the installation, so handing it to another client is for an unlimited admin
  let clientId: number | null | undefined
  if (body.clientId !== undefined) {
    const unlimited = requireUnlimited(await adminScope(session.user?.id ?? ''))
    if (unlimited) return unlimited
    clientId = body.clientId === null || body.clientId === '' ? null : Number(body.clientId)
    if (clientId !== null && !Number.isSafeInteger(clientId)) return NextResponse.json({ error: 'bad clientId' }, { status: 400 })
  }
  const ok = await updateSite(id, {
    name: typeof body.name === 'string' ? body.name : undefined,
    notes: typeof body.notes === 'string' ? body.notes : undefined,
    clientId,
  })
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'nothing to change' }, { status: 400 })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  // removing a site removes it for everyone, so that stays with an unlimited admin
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const done = await deleteSite(id)
  return 'error' in done ? NextResponse.json(done, { status: 400 }) : NextResponse.json({ ok: true })
}
