import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { deletePlan, savePlan, validPlan } from '@/lib/backupPlans'
import { mayPlan, viewer } from '@/lib/backupPage'
import { logger } from '@/lib/logger'

// PUT / DELETE /api/backups/plans/<id> — change or drop a plan. The copies it made stay where they are.
export const dynamic = 'force-dynamic'
type Ctx = { params: Promise<{ id: string }> }

export async function PUT(req: Request, { params }: Ctx) {
  const { error } = await requireRole('admin')
  if (error) return error
  const plan = validPlan(await req.json().catch(() => null))
  if (!plan) return NextResponse.json({ error: 'bad plan' }, { status: 400 })
  const v = await viewer(), old = await prisma.backupPlan.findUnique({ where: { id: (await params).id } })
  if (!old) return NextResponse.json({ error: 'not found' }, { status: 404 })
  // both the host it is on and the one it goes to
  if (!(await mayPlan(v, old.hostId)) || !(await mayPlan(v, plan.hostId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  await savePlan(plan, v.name, old.id)
  logger.warn({ audit: 'backup-plan', user: v.name, id: old.id, ...plan }, 'backup plan changed')
  return NextResponse.json({ id: old.id })
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const { error } = await requireRole('admin')
  if (error) return error
  const v = await viewer(), old = await prisma.backupPlan.findUnique({ where: { id: (await params).id } })
  if (!old) return NextResponse.json({ error: 'not found' }, { status: 404 })
  if (!(await mayPlan(v, old.hostId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  await deletePlan(old.id)
  logger.warn({ audit: 'backup-plan', user: v.name, id: old.id }, 'backup plan dropped')
  return NextResponse.json({ ok: true })
}
