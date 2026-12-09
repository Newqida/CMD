import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireUnlimited } from '@/lib/accessAdmin'
import { updateClient, deleteClient } from '@/lib/clients'

export const dynamic = 'force-dynamic'

const idOf = (v: string): number | null => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const body = (await req.json().catch(() => null)) as { name?: unknown; notes?: unknown } | null
  if (!body) return NextResponse.json({ error: 'bad body' }, { status: 400 })
  const ok = await updateClient(id, {
    name: typeof body.name === 'string' ? body.name : undefined,
    notes: typeof body.notes === 'string' ? body.notes : undefined,
  })
  return ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'nothing to change' }, { status: 400 })
}

// The sites of a deleted client stay standing with nobody named: a client is a label, and losing it must
// never take the iron with it. The answer says how many sites just became unassigned.
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const done = await deleteClient(id)
  return 'error' in done ? NextResponse.json(done, { status: 400 }) : NextResponse.json(done)
}
