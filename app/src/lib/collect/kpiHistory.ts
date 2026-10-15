// History for the KPI tile sparklines — following the shared Dashboard range (RangeContext).
// The same queries as the kpi collector, but with the chosen window and a short cache.
import { hostInstance } from '@/lib/inventory'
import { queryRange } from './prom'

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

export interface KpiHistoryPoint { ts: number; cpu: number; mem: number; rootfs: number }
const cache = new Map<string, { expiresAt: number; data: KpiHistoryPoint[] }>()

export async function fetchKpiHistory(range: KpiRange): Promise<KpiHistoryPoint[]> {
  const hit = cache.get(range)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  const { seconds, step } = RANGES[range]
  const win = Math.min(300, Math.max(30, step * 4))
  const end = Math.floor(Date.now() / 1000)
  const start = end - seconds
  const host = hostInstance()
  const [cpu, mem, rootfs] = await Promise.all([
    queryRange(`avg(100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[${win}s])) * 100))`, start, end, step),
    queryRange('sum(node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)', start, end, step),
    queryRange(`node_filesystem_size_bytes{mountpoint="/",instance="${host}"} - node_filesystem_avail_bytes{mountpoint="/",instance="${host}"}`, start, end, step),
  ])
  const byTs = new Map<number, KpiHistoryPoint>()
  const merge = (rows: typeof cpu, key: 'cpu' | 'mem' | 'rootfs') => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const cur = byTs.get(ts) ?? { ts, cpu: 0, mem: 0, rootfs: 0 }
      cur[key] = Number(v) || 0
      byTs.set(ts, cur)
    }
  }
  merge(cpu, 'cpu'); merge(mem, 'mem'); merge(rootfs, 'rootfs')
  const data = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts)
  cache.set(range, { expiresAt: Date.now() + Math.min(30_000, step * 1000), data })
  return data
}
