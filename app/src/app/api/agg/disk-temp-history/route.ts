import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { fetchDiskTempHistory, isTempRange } from '@/lib/collect/diskTempHistory'
import { withMetrics } from '@/lib/metrics'
import { agentGate } from '@/lib/agentAccess'
import { hostSel } from '@/lib/agentIron'

// /api/agg/disk-temp-history?range=30s|1m|5m|15m|1h|1d|7d — temperature of every disk over time (smartctl_exporter).
export const dynamic = 'force-dynamic'

async function handleGet(req: NextRequest) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const range = req.nextUrl.searchParams.get('range') ?? '1d'
  if (!isTempRange(range)) return NextResponse.json({ error: `invalid range: ${range}` }, { status: 400 })
  // ?server=<agent id> — that server's disks, for its own dashboard
  const server = req.nextUrl.searchParams.get('server')
  const gate = server ? await agentGate(server) : null
  if (gate && !gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  try { return NextResponse.json(await fetchDiskTempHistory(range, gate ? hostSel(gate.agent.hostname) : '')) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }) }
}

// request count and duration per route: cmd_http_* (lib/metrics.ts)
export const GET = withMetrics('/api/agg/disk-temp-history', handleGet)
