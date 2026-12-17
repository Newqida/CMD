// History for the KPI tile sparklines (CPU and RAM of the host) — following the shared Dashboard range (RangeContext).
// The same queries as the kpi collector, but with the chosen window and a short cache.
import { queryRange } from './prom'
import { KPI_CPU, KPI_MEM_USED, type KpiHistoryPoint } from './collectors/normal'

export type KpiRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
const RANGES: Record<KpiRange, { seconds: number; step: number }> = {
  '30s': { seconds: 30, step: 5 },
  '1m': { seconds: 60, step: 5 },
  '5m': { seconds: 300, step: 15 },
  '15m': { seconds: 900, step: 30 },
  '1h': { seconds: 3600, step: 60 },
  '1d': { seconds: 86400, step: 900 },
  '7d': { seconds: 7 * 86400, step: 3600 },
}
export const isKpiRange = (x: string): x is KpiRange => x in RANGES

export type { KpiHistoryPoint }
const cache = new Map<string, { expiresAt: number; data: KpiHistoryPoint[] }>()

/** sel — another machine's metrics (`cmd_host="…"`); left out, this installation's host */
export async function fetchKpiHistory(range: KpiRange, sel?: string): Promise<KpiHistoryPoint[]> {
  const key = `${range}|${sel ?? ''}`
  const hit = cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  const { seconds, step } = RANGES[range]
  const win = Math.min(300, Math.max(30, step * 4))
  const end = Math.floor(Date.now() / 1000)
  const start = end - seconds
  const [cpu, mem] = await Promise.all([
    queryRange(sel ? KPI_CPU(`${win}s`, sel) : KPI_CPU(`${win}s`), start, end, step),
    queryRange(sel ? KPI_MEM_USED(sel) : KPI_MEM_USED(), start, end, step),
  ])
  const byTs = new Map<number, KpiHistoryPoint>()
  const merge = (rows: typeof cpu, key: 'cpu' | 'mem') => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const cur = byTs.get(ts) ?? { ts, cpu: 0, mem: 0 }
      cur[key] = Number(v) || 0
      byTs.set(ts, cur)
    }
  }
  merge(cpu, 'cpu'); merge(mem, 'mem')
  const data = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts)
  cache.set(key, { expiresAt: Date.now() + Math.min(30_000, step * 1000), data })
  return data
}
