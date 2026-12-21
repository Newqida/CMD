import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { deleteSource, saveSource, validSource } from '@/lib/sources'
import { overHttps, SAVE_STATUS } from '@/lib/sourceRequest'
import { switchPorts } from '@/lib/sourcePorts'

// GET    /api/sites/<id>/sources/<source> — the ports of a switch: link, speed, traffic now.
// PUT    …  — the same source with its login entered again (there is no old password to keep: nobody can read it).
//             It also means "the certificate it shows now is the right one".
// DELETE …  — stop reading it. A Proxmox host known only from here leaves the list of servers; its device in
//             Inventory stays.
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string; source: string }> }

async function open(ctx: Ctx) {
  const { session, error } = await requireRole('admin')
  if (error) return { error }
  const p = await ctx.params
  const site = Number(p.id)
  if (!Number.isSafeInteger(site) || site <= 0) return { error: NextResponse.json({ error: 'bad id' }, { status: 400 }) }
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), site)
  if (denied) return { error: denied }
  return { site, source: p.source, user: session.user?.name ?? session.user?.id ?? 'admin' }
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const at = await open(ctx)
  if ('error' in at) return at.error
  const src = await prisma.source.findFirst({ where: { id: at.source, siteId: at.site, kind: 'snmp' }, select: { id: true } })
  if (!src) return NextResponse.json({ error: 'not-found' }, { status: 404 })
  return NextResponse.json({ ports: await switchPorts(src.id) }, { headers: { 'Cache-Control': 'no-store' } })
}

export async function PUT(req: NextRequest, ctx: Ctx) {
  const at = await open(ctx)
  if ('error' in at) return at.error
  if (!overHttps(req)) return NextResponse.json({ error: 'https' }, { status: 400 })
  const body = await req.json().catch(() => null)
  const input = validSource(body)
  if ('problem' in input) return NextResponse.json({ error: input.problem }, { status: 400 })
  const collectorId = typeof body?.collectorId === 'string' && body.collectorId ? body.collectorId : undefined
  const done = await saveSource(at.site, input, { id: at.source, collectorId, by: at.user })
  if (!done.ok) return NextResponse.json({ error: done.reason }, { status: SAVE_STATUS[done.reason] })
  logger.warn({ audit: 'site-source', user: at.user, site: at.site, source: at.source, kind: input.kind, address: input.address, username: input.username }, 'source changed')
  return NextResponse.json({ ok: true, id: done.id })
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const at = await open(ctx)
  if ('error' in at) return at.error
  if (!(await deleteSource(at.site, at.source))) return NextResponse.json({ error: 'not-found' }, { status: 404 })
  logger.warn({ audit: 'site-source', user: at.user, site: at.site, source: at.source }, 'source removed')
  return NextResponse.json({ ok: true })
}
