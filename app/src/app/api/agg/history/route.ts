import { NextRequest, NextResponse } from 'next/server'
import { fetchHistory, isValidMetric } from '@/lib/collect/history'

// /api/agg/history?metric=cpu|mem&hours=N — range-запрос в Prometheus с TTL-кэшем 60s
// (src/lib/collect/history.ts, бывший aggregator /agg/history).

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const metric = req.nextUrl.searchParams.get('metric') ?? 'cpu'
  const hours = Math.min(720, Math.max(1 / 120, parseFloat(req.nextUrl.searchParams.get('hours') ?? '24') || 24))
  if (!isValidMetric(metric)) {
    return NextResponse.json({ error: `invalid metric: ${metric}` }, { status: 400 })
  }
  try {
    return NextResponse.json(await fetchHistory(metric, hours))
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
