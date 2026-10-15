// Disk temperature history for the Dashboard chart: a Prometheus range query (smartctl_exporter) with a short cache.
import { queryRange, query } from './prom'

export type TempRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
const RANGES: Record<TempRange, { seconds: number; step: number; ttl: number }> = {
  '30s': { seconds: 30, step: 5, ttl: 5_000 },
  '1m': { seconds: 60, step: 5, ttl: 5_000 },
  '5m': { seconds: 300, step: 15, ttl: 10_000 },
  '15m': { seconds: 900, step: 30, ttl: 15_000 },
  '1h': { seconds: 3600, step: 60, ttl: 30_000 },
  '1d': { seconds: 86400, step: 300, ttl: 30_000 },
  '7d': { seconds: 7 * 86400, step: 1800, ttl: 30_000 },
}
export const isTempRange = (x: string): x is TempRange => x in RANGES

export interface DiskTempHistory { range: TempRange; series: string[]; data: Record<string, number>[] }
const cache = new Map<string, { expiresAt: number; data: DiskTempHistory }>()

export async function fetchDiskTempHistory(range: TempRange): Promise<DiskTempHistory> {
  const hit = cache.get(range)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  const cfg = RANGES[range]
  const end = Math.floor(Date.now() / 1000)
  const [rows, info] = await Promise.all([
    queryRange('max by (device) (smartctl_device_temperature{temperature_type="current"})', end - cfg.seconds, end, cfg.step),
    query('smartctl_device'),
  ])
  // series caption: model + the tail of the identifier (identical disks share the model name)
  const label = new Map<string, string>()
  for (const r of info) label.set(r.metric.device, `${(r.metric.model_name ?? 'disk').split(' ').slice(0, 2).join(' ')} ·${r.metric.device.slice(-4)}`)
  const byTs = new Map<number, Record<string, number>>()
  const series: string[] = []
  for (const r of rows) {
    const name = label.get(r.metric.device) ?? r.metric.device
    series.push(name)
    for (const [ts, v] of r.values) {
      const row = byTs.get(ts) ?? { ts }
      row[name] = Number(v)
      byTs.set(ts, row)
    }
  }
  const data = { range, series, data: Array.from(byTs.values()).sort((a, b) => a.ts - b.ts) }
  cache.set(range, { expiresAt: Date.now() + cfg.ttl, data })
  return data
}
