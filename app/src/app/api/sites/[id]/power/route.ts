import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { logger } from '@/lib/logger'
import { prisma } from '@/lib/prisma'
import { confirmPhrase, createPowerTask, isPowerAction, powerJournal } from '@/lib/powerTasks'
import { powerTargetsOfSite } from '@/lib/powerTargets'

// The person's end of power at a site CMD cannot reach into.
//
// GET  /api/sites/<id>/power — what can be switched there, and the journal of what has been.
// POST /api/sites/<id>/power — ask for it: { target, action, confirm }.
//
// Four gates, and all four are on this side because the agent cannot judge any of them:
//   1. an admin — the role, as with the host of this installation;
//   2. who may control THIS site (lib/access.ts): a site handed to one admin is not everyone's to stop;
//   3. the header x-cc-danger, so nothing here can be triggered by following a link;
//   4. the exact phrase, which names the site — the mistake worth preventing is the right button on the
//      wrong site.
export const dynamic = 'force-dynamic'

const idOf = (v: string): number | null => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

async function siteAndScope(ctxId: string, userId: string) {
  const id = idOf(ctxId)
  if (id === null) return { error: NextResponse.json({ error: 'bad id' }, { status: 400 }) }
  const denied = requireSiteControl(await adminScope(userId), id)
  if (denied) return { error: denied }
  const site = await prisma.site.findUnique({ where: { id }, select: { id: true, name: true } })
  if (!site) return { error: NextResponse.json({ error: 'no such site' }, { status: 404 }) }
  return { site }
}

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const found = await siteAndScope((await ctx.params).id, session.user?.id ?? '')
  if ('error' in found) return found.error
  const [targets, journal] = await Promise.all([
    powerTargetsOfSite(found.site.id),
    powerJournal(found.site.id),
  ])
  return NextResponse.json({ site: found.site.name, targets, journal })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const found = await siteAndScope((await ctx.params).id, session.user?.id ?? '')
  if ('error' in found) return found.error
  const site = found.site
  const user = session.user?.name ?? session.user?.id ?? 'admin'

  if (req.headers.get('x-cc-danger') !== 'yes') {
    return NextResponse.json({ error: 'missing x-cc-danger header' }, { status: 400 })
  }

  const body = (await req.json().catch(() => null)) as
    { target?: unknown; action?: unknown; confirm?: unknown } | null
  const target = typeof body?.target === 'string' ? body.target : ''
  const action = body?.action
  if (!target || !isPowerAction(action)) {
    return NextResponse.json({ error: 'expected { target, action: off|restart|on, confirm }' }, { status: 400 })
  }

  // the target has to be one this site's granted collector actually reads: the address never comes from the
  // body alone, or a power request would be a way to reach any address the collector can see
  const targets = await powerTargetsOfSite(site.id)
  const chosen = targets.find((t) => t.target === target)
  if (!chosen) {
    logger.warn({ audit: 'site-power', user, site: site.name, target }, 'power asked for something this site does not offer')
    return NextResponse.json({ error: 'this site has no such power target' }, { status: 404 })
  }

  const phrase = confirmPhrase(action, site.name)
  if (body?.confirm !== phrase) {
    return NextResponse.json({
      error: 'confirmation phrase mismatch',
      hint: `body.confirm must equal "${phrase}" verbatim`,
    }, { status: 400 })
  }

  const task = await createPowerTask({
    siteId: site.id,
    collectorId: chosen.collectorId,
    target: chosen.target,
    label: chosen.label,
    action,
    requestedBy: user,
  })
  logger.warn({
    audit: 'site-power', user, site: site.name, target: chosen.target, label: chosen.label, action, task: task.id,
  }, 'power asked for a machine at a site')
  return NextResponse.json({ ok: true, task: task.id, expiresAt: task.expiresAt.toISOString() })
}
