import { NextRequest, NextResponse } from 'next/server'
import { fetchZfsVdevHistory, isValidRange, isValidMetric } from '@/lib/collect/zfsVdevHistory'

// /api/agg/zfs-vdev-history?range=1d|7d|14d&metric=bytes|iops — I/O per pool vdev
// (zfs-vdev exporter). Shape {data, series, range, metric}, 60s cache inside the module.

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const range = req.nextUrl.searchParams.get('range') ?? '1d'
  const metric = req.nextUrl.searchParams.get('metric') ?? 'bytes'
  if (!isValidRange(range)) return NextResponse.json({ error: `invalid range: ${range}` }, { status: 400 })
  if (!isValidMetric(metric)) return NextResponse.json({ error: `invalid metric: ${metric}` }, { status: 400 })
  try {
    return NextResponse.json(await fetchZfsVdevHistory(range, metric))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
