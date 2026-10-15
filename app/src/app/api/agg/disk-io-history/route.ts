import { NextRequest, NextResponse } from 'next/server'
import { fetchDiskIoHistory, isValidRange, isValidMetric } from '@/lib/collect/diskIoHistory'

// /api/agg/disk-io-history?range=1m|2h|1d|7d&metric=bytes|iops — sda (системный RAID PERC)
// + pool (sd[b-j]). Формат role:vdev:direction, как zfs-vdev-history (VdevIOChart).
// Кэш — внутри fetchDiskIoHistory (5s…60s по диапазону).

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const range = req.nextUrl.searchParams.get('range') ?? '1d'
  const metric = req.nextUrl.searchParams.get('metric') ?? 'bytes'
  if (!isValidRange(range)) return NextResponse.json({ error: `invalid range: ${range}` }, { status: 400 })
  if (!isValidMetric(metric)) return NextResponse.json({ error: `invalid metric: ${metric}` }, { status: 400 })
  try {
    return NextResponse.json(await fetchDiskIoHistory(range, metric))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
