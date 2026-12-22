// The last hour of every guest of another machine, for the table of its dashboard: the line of its load and, in the
// last point, what goes through its network and disks now. A Proxmox read by a collector has it in the metrics
// (sourceReadings.ts, guestMetrics); one the hub reads itself is asked for its own history, once a minute.

import { query, queryRange } from '@/lib/collect/prom'
import { rate } from '@/lib/collect/rate'
import { getGuestRrd, type PveTarget } from '@/lib/proxmox'

export interface GuestPoint { ts: number; cpu: number; netin?: number; netout?: number; diskread?: number; diskwrite?: number }
export type GuestLoad = Record<string, GuestPoint[]>

const NOW = {
  netin: 'cmd_guest_receive_bytes_total', netout: 'cmd_guest_transmit_bytes_total',
  diskread: 'cmd_guest_disk_read_bytes_total', diskwrite: 'cmd_guest_disk_written_bytes_total',
} as const

/** sel — the machine's label matcher (`cmd_host="…"`) */
export async function guestLoadFromMetrics(sel: string): Promise<GuestLoad> {
  const end = Math.floor(Date.now() / 1000)
  const keys = Object.keys(NOW) as (keyof typeof NOW)[]
  const [cpu, ...now] = await Promise.all([
    queryRange(`cmd_guest_cpu_ratio{${sel}}`, end - 3600, end, 60),
    ...keys.map((k) => query(rate(`${NOW[k]}{${sel}}`, 'now'))),
  ])
  const out: GuestLoad = {}
  for (const s of cpu) if (s.metric.vmid) out[s.metric.vmid] = s.values.map(([ts, v]) => ({ ts, cpu: Number(v) || 0 }))
  keys.forEach((k, i) => {
    for (const r of now[i]) {
      const last = out[r.metric.vmid ?? '']?.at(-1), v = Number(r.value[1])
      if (last && Number.isFinite(v)) last[k] = v
    }
  })
  return out
}

const cache = new Map<string, { until: number; data: Promise<GuestLoad> }>()

export function guestLoadFromPve(key: string, guests: { vmid: number; type: 'lxc' | 'qemu'; status: string }[], target: PveTarget): Promise<GuestLoad> {
  const hit = cache.get(key)
  if (hit && hit.until > Date.now()) return hit.data
  const data = Promise.all(guests.filter((g) => g.status === 'running').map(async (g) =>
    [String(g.vmid), await getGuestRrd(g.type, g.vmid, 'hour', target).catch(() => [])] as const)).then((l) => Object.fromEntries(l))
  cache.set(key, { until: Date.now() + 60_000, data })
  return data
}
