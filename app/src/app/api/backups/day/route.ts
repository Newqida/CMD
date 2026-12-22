import { NextRequest, NextResponse } from 'next/server'
import { requireReader } from '@/lib/auth'
import { copiesOfDay, viewer } from '@/lib/backupPage'
import { validZone } from '@/lib/backupTime'

// GET /api/backups/day?day=2026-12-22&tz=Europe/Warsaw — the copies of one day, those already removed included.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireReader()
  if (denied) return denied
  const day = req.nextUrl.searchParams.get('day') ?? '', tz = req.nextUrl.searchParams.get('tz')
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) return NextResponse.json({ error: 'bad day' }, { status: 400 })
  return NextResponse.json(await copiesOfDay(await viewer(), day, validZone(tz) ? tz : 'UTC'))
}
