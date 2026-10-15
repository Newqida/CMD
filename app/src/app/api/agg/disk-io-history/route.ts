import { NextRequest, NextResponse } from 'next/server'
import { fetchDiskIoHistory, isValidRange, isValidMetric } from '@/lib/collect/diskIoHistory'

// /api/agg/disk-io-history?range=30s|1m|5m|15m|1h|1d|7d&metric=bytes|iops — sda (system RAID)
// + pool (sd[b-j]). Format role:vdev:direction, like zfs-vdev-history (VdevIOChart).
// Cache — inside fetchDiskIoHistory (5s…30s by range).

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
