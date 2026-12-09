import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { connectionById, updateConnection, deleteConnection } from '@/lib/connections'
import type { SecretFields } from '@/lib/secretBox'

export const dynamic = 'force-dynamic'

const idOf = (v: string): number | null => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

const fields = (v: unknown): SecretFields | undefined => {
  if (v === undefined || v === null || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: SecretFields = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && k.length <= 40 && val.length <= 500) out[k] = val
  }
  return out
}

/** This connection belongs to a site: only an admin who controls that site may touch it. */
async function guard(id: number, userId: string): Promise<NextResponse | null> {
  const c = await connectionById(id)
  if (!c) return NextResponse.json({ error: 'no such connection' }, { status: 404 })
  return requireSiteControl(await adminScope(userId), c.siteId)
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const denied = await guard(id, session.user?.id ?? '')
  if (denied) return denied
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!b) return NextResponse.json({ error: 'bad body' }, { status: 400 })
  const done = await updateConnection(id, {
    name: typeof b.name === 'string' ? b.name : undefined,
    url: typeof b.url === 'string' ? b.url : undefined,
    enabled: typeof b.enabled === 'boolean' ? b.enabled : undefined,
    options: b.options === undefined ? undefined : ((b.options ?? null) as Record<string, unknown> | null),
    secrets: fields(b.secrets),
  })
  if (typeof done === 'object') return NextResponse.json(done, { status: 400 })
  return done ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'nothing to change' }, { status: 400 })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const denied = await guard(id, session.user?.id ?? '')
  if (denied) return denied
  return (await deleteConnection(id)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'no such connection' }, { status: 404 })
}
