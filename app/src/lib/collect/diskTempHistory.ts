// Disk temperature history for the Dashboard chart: a Prometheus range query (smartctl_exporter) with a short cache.
import { diskKey, uniqueDisks } from '@/lib/collect/collectors/monitoring'
import { queryRange, query } from './prom'

export type TempRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
export const HISTORY_RANGES: Record<TempRange, { seconds: number; step: number; ttl: number }> = {
  '30s': { seconds: 30, step: 5, ttl: 5_000 },
  '1m': { seconds: 60, step: 5, ttl: 5_000 },
  '5m': { seconds: 300, step: 15, ttl: 10_000 },
  '15m': { seconds: 900, step: 30, ttl: 15_000 },
  '1h': { seconds: 3600, step: 60, ttl: 30_000 },
  '1d': { seconds: 86400, step: 300, ttl: 30_000 },
  '7d': { seconds: 7 * 86400, step: 1800, ttl: 30_000 },
}
export const isTempRange = (x: string): x is TempRange => x in HISTORY_RANGES

export interface DiskTempHistory { range: TempRange; series: string[]; data: Record<string, number>[] }
const cache = new Map<string, { expiresAt: number; data: DiskTempHistory }>()

/** sel — the label matcher of one machine; left out, every disk this installation knows */
export async function fetchDiskTempHistory(range: TempRange, sel = ''): Promise<DiskTempHistory> {
  const key = `${range}|${sel}`
  const hit = cache.get(key)
  if (hit && hit.expiresAt > Date.now()) return hit.data
  const cfg = HISTORY_RANGES[range]
  const end = Math.floor(Date.now() / 1000)
  const [rows, info] = await Promise.all([
    queryRange(`max by (device, cmd_host, instance) (smartctl_device_temperature{temperature_type="current"${sel && `,${sel}`}})`, end - cfg.seconds, end, cfg.step),
    query(sel ? `smartctl_device{${sel}}` : 'smartctl_device'),
  ])
  // series caption: the disk model; identical models get a number (" 2", " 3") instead of a serial tail
  const label = new Map<string, string>()
  const used = new Map<string, number>()
  for (const r of uniqueDisks(info).sort((a, b) => diskKey(a.metric).localeCompare(diskKey(b.metric)))) {
    const model = r.metric.model_name ?? 'disk'
    const n = (used.get(model) ?? 0) + 1
    used.set(model, n)
    label.set(diskKey(r.metric), n === 1 ? model : `${model} ${n}`)
  }
  const byTs = new Map<number, Record<string, number>>()
  const series: string[] = []
  for (const r of rows) {
    // the second path to a disk already on the chart (uniqueDisks) has no caption of its own
    if (info.length && !label.has(diskKey(r.metric))) continue
    const name = label.get(diskKey(r.metric)) ?? r.metric.device
    series.push(name)
    for (const [ts, v] of r.values) {
      const row = byTs.get(ts) ?? { ts }
      row[name] = Number(v)
      byTs.set(ts, row)
    }
  }
  const data = { range, series, data: Array.from(byTs.values()).sort((a, b) => a.ts - b.ts) }
  cache.set(key, { expiresAt: Date.now() + cfg.ttl, data })
  return data
}
