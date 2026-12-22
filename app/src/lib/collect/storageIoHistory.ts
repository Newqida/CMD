// Storage I/O history for the Dashboard chart. Groups come from the storage layout (normal.storageLayout):
//   pools — the root disks and every ZFS pool (sum over its disks)
//   vdevs — every vdev of every pool (raidz1-0, special mirror, log, cache…); the root is only in "pools"
// node_exporter node_disk_* of the host, read and write; two range queries for all disks, summed per group here.

import { hostInstance } from '@/lib/inventory'
import { get } from './store'
import { query, queryRange, type PromInstantResult, type PromRangeResult } from './prom'
import { rate } from './rate'
import type { StorageLayout } from './storageLayout'

export type IoRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
export type IoMetric = 'bytes' | 'iops'
export type IoView = 'pools' | 'vdevs'

const RANGES: Record<IoRange, { seconds: number; step: number }> = {
  '30s': { seconds: 30, step: 5 }, '1m': { seconds: 60, step: 5 }, '5m': { seconds: 300, step: 5 }, '15m': { seconds: 900, step: 15 },
  '1h': { seconds: 3600, step: 60 }, '1d': { seconds: 86400, step: 300 }, '7d': { seconds: 7 * 86400, step: 1800 },
}
export const isIoRange = (x: string): x is IoRange => x in RANGES
export const isIoMetric = (x: string): x is IoMetric => x === 'bytes' || x === 'iops'
export const isIoView = (x: string): x is IoView => x === 'pools' || x === 'vdevs'

export interface IoGroup { key: string; label: string; kind: string; devices: string[] }
export interface IoHistory { groups: IoGroup[]; data: Record<string, number>[] }

const ROLE_LABEL: Record<string, string> = { special: 'special', logs: 'log', cache: 'cache', spares: 'spare', dedup: 'dedup' }

function ioGroups(layout: StorageLayout, view: IoView): IoGroup[] {
  const groups: IoGroup[] = []
  const rootLabel = layout.root.kind === 'zfs' ? layout.root.name : layout.root.kind === 'lvm' ? `LVM ${layout.root.name}` : layout.root.name
  if (view === 'pools' && layout.root.devices.length && layout.root.kind !== 'zfs') groups.push({ key: 'root', label: rootLabel, kind: 'root', devices: layout.root.devices })
  for (const p of layout.pools) {
    if (view === 'pools') {
      groups.push({ key: p.name, label: p.name, kind: 'pool', devices: Array.from(new Set(p.groups.flatMap((g) => g.vdevs.flatMap((v) => v.disks.map((d) => d.dev))))) })
      continue
    }
    for (const g of p.groups) {
      for (const v of g.vdevs) {
        const label = g.role === 'data' ? `${p.name} · ${v.name}` : `${p.name} · ${ROLE_LABEL[g.role] ?? g.role}${v.kind === 'disk' ? '' : ` ${v.name}`}`
        groups.push({ key: `${p.name}/${g.role}/${v.name}`, label, kind: g.role, devices: v.disks.map((d) => d.dev) })
      }
    }
  }
  return groups.filter((g) => g.devices.length > 0)
}

const cache = new Map<string, { expiresAt: number; data: Promise<[PromRangeResult[], PromRangeResult[]]> }>()

/** other — another machine: its layout and the label matcher of its metrics; left out, this installation's host */
export async function fetchStorageIo(range: IoRange, metric: IoMetric, view: IoView, other?: { layout: StorageLayout | null; sel: string }): Promise<IoHistory> {
  const layout = other ? other.layout : get<StorageLayout | null>('normal.storageLayout')?.data
  if (!layout) return { groups: [], data: [] }
  const groups = ioGroups(layout, view)
  const key = `${other?.sel ?? ''}:${range}:${metric}:${view}:${groups.map((g) => g.key).join(',')}`
  const { seconds, step } = RANGES[range]
  const win = Math.max(30, step * 2)
  const end = Math.floor(Date.now() / 1000)
  const devs = Array.from(new Set(groups.flatMap((g) => g.devices)))
  if (devs.length === 0) return { groups, data: [] }
  const sel = `${other?.sel ?? `instance="${hostInstance()}"`},device=~"${devs.join('|')}"`
  const [rd, wr] = metric === 'bytes'
    ? ['node_disk_read_bytes_total', 'node_disk_written_bytes_total']
    : ['node_disk_reads_completed_total', 'node_disk_writes_completed_total']
  // the line is kept for a while, its last point never: that one is this moment, whatever the step of the range
  const hit = cache.get(key)
  const past = hit && hit.expiresAt > Date.now() ? hit.data : Promise.all([
    queryRange(`rate(${rd}{${sel}}[${win}s])`, end - seconds, end, step),
    queryRange(`rate(${wr}{${sel}}[${win}s])`, end - seconds, end, step),
  ])
  if (past !== hit?.data) {
    cache.set(key, { expiresAt: Date.now() + Math.min(30_000, step * 800), data: past })
    past.catch(() => cache.delete(key))
  }
  const [[reads, writes], readNow, writeNow] = await Promise.all([past, query(rate(`${rd}{${sel}}`, 'now')), query(rate(`${wr}{${sel}}`, 'now'))])
  // device → group keys (a disk can be in several vdev groups: a partition for log and one for special)
  const byDev = new Map<string, string[]>()
  for (const g of groups) for (const d of g.devices) byDev.set(d, [...(byDev.get(d) ?? []), g.key])
  const rows = new Map<number, Record<string, number>>()
  const add = (series: PromRangeResult[], dir: 'read' | 'write') => {
    for (const s of series) {
      for (const gk of byDev.get(s.metric.device ?? '') ?? []) {
        for (const [ts, v] of s.values) {
          const row = rows.get(ts) ?? { ts }
          row[`${gk}:${dir}`] = (row[`${gk}:${dir}`] ?? 0) + (Number(v) || 0)
          rows.set(ts, row)
        }
      }
    }
  }
  add(reads, 'read'); add(writes, 'write')
  const at = (list: PromInstantResult[]): PromRangeResult[] => list.map((s) => ({ metric: s.metric, values: [[end, s.value[1]]] }))
  rows.delete(end)
  add(at(readNow), 'read'); add(at(writeNow), 'write')
  return { groups, data: Array.from(rows.values()).sort((a, b) => a.ts - b.ts) }
}
