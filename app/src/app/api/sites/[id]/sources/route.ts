import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { logger } from '@/lib/logger'
import { collectorsOf, hostsOf, listSources, saveSource, validSource } from '@/lib/sources'
import { overHttps, SAVE_STATUS } from '@/lib/sourceRequest'

// GET  /api/sites/<id>/sources — what the collector of this site reads, how that goes, and which collectors there are.
// POST /api/sites/<id>/sources { kind, name, address, username, password, … } — one more. The password is sealed to
//      the collector at once (lib/sourceSeal.ts) and is never given back, by this route or any other.
// An admin who may control this site. Over HTTPS only: a password does not cross the network in the open.
export const dynamic = 'force-dynamic'

const idOf = (v: string): number | null => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null }

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), id)
  if (denied) return denied
  const [sources, collectors, hosts] = await Promise.all([listSources(id), collectorsOf(id), hostsOf(id)])
  return NextResponse.json({ sources, collectors, hosts, https: overHttps(req) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), id)
  if (denied) return denied
  if (!overHttps(req)) return NextResponse.json({ error: 'https' }, { status: 400 })

  const body = await req.json().catch(() => null)
  const input = validSource(body)
  if ('problem' in input) return NextResponse.json({ error: input.problem }, { status: 400 })
  const collectorId = typeof body?.collectorId === 'string' && body.collectorId ? body.collectorId : undefined
  const user = session.user?.name ?? session.user?.id ?? 'admin'
  const done = await saveSource(id, input, { collectorId, by: user })
  if (!done.ok) return NextResponse.json({ error: done.reason }, { status: SAVE_STATUS[done.reason] })
  logger.warn({ audit: 'site-source', user, site: id, source: done.id, kind: input.kind, address: input.address, username: input.username }, 'source added')
  return NextResponse.json({ ok: true, id: done.id })
}
