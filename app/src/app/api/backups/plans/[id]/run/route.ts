import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { ownBackupsOn, startPlan } from '@/lib/backupPlans'
import { mayPlan, viewer } from '@/lib/backupPage'
import { logger } from '@/lib/logger'

// POST /api/backups/plans/<id>/run — do this plan now, besides its schedule. Admin with control of the host's site.
export const dynamic = 'force-dynamic'

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { error } = await requireRole('admin')
  if (error) return error
  const v = await viewer(), plan = await prisma.backupPlan.findUnique({ where: { id: (await params).id } })
  if (!plan) return NextResponse.json({ error: 'not found' }, { status: 404 })
  if (!(await mayPlan(v, plan.hostId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  if (!(await ownBackupsOn())) return NextResponse.json({ error: 'own backups are off' }, { status: 409 })
  const queued = await startPlan(plan, v.name)
  logger.warn({ audit: 'backup-run', user: v.name, id: plan.id, queued }, 'backup plan started by hand')
  return NextResponse.json({ queued })
}
