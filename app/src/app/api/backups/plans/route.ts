import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { savePlan, validPlan } from '@/lib/backupPlans'
import { mayPlan, viewer } from '@/lib/backupPage'
import { logger } from '@/lib/logger'

// POST /api/backups/plans — a new backup plan (lib/backupPlans.ts PlanInput). Admin with control of that host's site.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { error } = await requireRole('admin')
  if (error) return error
  const plan = validPlan(await req.json().catch(() => null))
  if (!plan) return NextResponse.json({ error: 'bad plan' }, { status: 400 })
  const v = await viewer()
  if (!(await mayPlan(v, plan.hostId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const { id } = await savePlan(plan, v.name)
  logger.warn({ audit: 'backup-plan', user: v.name, id, ...plan }, 'backup plan made')
  return NextResponse.json({ id })
}
