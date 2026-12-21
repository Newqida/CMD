import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { fetchStorageIo, isIoMetric, isIoRange, isIoView } from '@/lib/collect/storageIoHistory'
import { withMetrics } from '@/lib/metrics'
import { agentGate } from '@/lib/agentAccess'
import { agentStorage, hostSel } from '@/lib/agentIron'

// /api/agg/storage-io?range=30s…7d&metric=bytes|iops&view=pools|vdevs — disk I/O history grouped
// by the storage layout (root and pools, or vdevs). See lib/collect/storageIoHistory.ts.
export const dynamic = 'force-dynamic'

async function handleGet(req: NextRequest) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const sp = req.nextUrl.searchParams
  const range = sp.get('range') ?? '1h', metric = sp.get('metric') ?? 'bytes', view = sp.get('view') ?? 'pools'
  if (!isIoRange(range) || !isIoMetric(metric) || !isIoView(view)) return NextResponse.json({ error: 'invalid range, metric or view' }, { status: 400 })
  // ?server=<agent id> — that server's disks, for its own dashboard
  const server = req.nextUrl.searchParams.get('server')
  const gate = server ? await agentGate(server) : null
  if (gate && !gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  try {
    const other = gate ? { layout: await agentStorage(gate.agent), sel: hostSel(gate.agent.hostname) } : undefined
    return NextResponse.json(await fetchStorageIo(range, metric, view, other))
  }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 }) }
}

// request count and duration per route: cmd_http_* (lib/metrics.ts)
export const GET = withMetrics('/api/agg/storage-io', handleGet)
