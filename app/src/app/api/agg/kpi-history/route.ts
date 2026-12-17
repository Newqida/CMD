import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { fetchKpiHistory, isKpiRange } from '@/lib/collect/kpiHistory'
import { withMetrics } from '@/lib/metrics'
import { agentGate } from '@/lib/agentAccess'

// /api/agg/kpi-history?range=30s|1m|5m|15m|1h|1d|7d — host CPU and memory over time for the KPI tiles.
export const dynamic = 'force-dynamic'

async function handleGet(req: NextRequest) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const range = req.nextUrl.searchParams.get('range') ?? '1d'
  if (!isKpiRange(range)) return NextResponse.json({ error: `invalid range: ${range}` }, { status: 400 })
  // ?server=<agent id> — that server's history, for its own dashboard
  const server = req.nextUrl.searchParams.get('server')
  let sel: string | undefined
  if (server) {
    const gate = await agentGate(server)
    if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
    sel = `cmd_host="${gate.agent.hostname.replace(/["\\]/g, '')}"`
  }
  try { return NextResponse.json({ range, history: await fetchKpiHistory(range, sel) }) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }) }
}

// request count and duration per route: cmd_http_* (lib/metrics.ts)
export const GET = withMetrics('/api/agg/kpi-history', handleGet)
