import { NextRequest, NextResponse } from 'next/server'
import { requireReader, requireRole } from '@/lib/auth'
import { setOwnBackups } from '@/lib/backupPlans'
import { backupsPage, viewer } from '@/lib/backupPage'
import { validZone } from '@/lib/backupTime'
import { logger } from '@/lib/logger'

// GET /api/backups?tz=Europe/Warsaw — the Backups page: machines and their copies, a year of days, plans and runs.
// POST { on } — the switch of CMD's own backups. Admin without site limits; audited.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireReader()
  if (denied) return denied
  const tz = req.nextUrl.searchParams.get('tz')
  return NextResponse.json(await backupsPage(await viewer(), validZone(tz) ? tz : 'UTC'))
}

export async function POST(req: Request) {
  const { error } = await requireRole('admin')
  if (error) return error
  const v = await viewer()
  if (!v.access.unrestricted) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const on = (await req.json().catch(() => null))?.on
  if (typeof on !== 'boolean') return NextResponse.json({ error: 'expected { on: true | false }' }, { status: 400 })
  await setOwnBackups(on, v.name)
  logger.warn({ audit: 'backups-switch', user: v.name, on }, on ? 'own backups turned on' : 'own backups turned off')
  return NextResponse.json({ on })
}
