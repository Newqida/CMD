import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { fetchDiskTempHistory, isTempRange } from '@/lib/collect/diskTempHistory'

// /api/agg/disk-temp-history?range=30s|1m|5m|15m|1h|1d|7d — temperature of every disk over time (smartctl_exporter).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const range = req.nextUrl.searchParams.get('range') ?? '1d'
  if (!isTempRange(range)) return NextResponse.json({ error: `invalid range: ${range}` }, { status: 400 })
  try { return NextResponse.json(await fetchDiskTempHistory(range)) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }) }
}
