import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { loadInventory, nodeInstance } from '@/lib/inventory'
import { get } from '@/lib/collect/store'
import { query, queryRange, type PromInstantResult } from '@/lib/collect/prom'
import { getGuestConfig, type ProxmoxGuest } from '@/lib/collect/clients/proxmox'
import { resolveEndpoint, type Endpoint } from '@/lib/collect/collectors/flows'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'
import type { ProbesSnapshot, Probe } from '@/lib/collect/collectors/monitoring'

// Everything about one container or VM for /infrastructure/{vmid}: config (Proxmox), live state (normal.guests collector),
// 24 h charts (pve-exporter), "where it goes / who comes to it" (gateway flow-exporter: now + 24 h volume),
// last backup, alerts, domain probe.

export const dynamic = 'force-dynamic'

export interface GuestFlow {
  peer: Endpoint
  dport: string
  proto: string
  nowBps: number         // both directions, now
  bytes24h: number       // both directions, 24 h
  sentBytes24h: number   // sent by the connection INITIATOR
  recvBytes24h: number   // received by the initiator
}

export interface GuestDetail {
  vmid: number
  name: string
  type: 'lxc' | 'qemu'
  status: string
  ip: string | null
  vlan: number | null
  domain: string | null
  live: { cpu: number | null; cpus: number | null; mem: number | null; maxmem: number | null; disk: number | null; maxdisk: number | null; uptime: number | null }
  config: { cores: number | null; memoryMb: number | null; swapMb: number | null; rootfs: string | null; net0: string | null; onboot: boolean | null; ostype: string | null; tags: string[]; unprivileged: boolean | null; features: string | null; description: string | null }
  history: { ts: number; cpu: number | null; mem: number | null; rx: number | null; tx: number | null }[]
  outbound: GuestFlow[]   // the CT/VM is the initiator: where it goes
  inbound: GuestFlow[]    // coming to the CT/VM: who and on which port
  flowsNote: 'ok' | 'no-ip' | 'no-data'
  backup: { name: string; ctime: number; size: number } | null
  backupCount: number
  alerts: { name: string; severity: string; summary: string; since: string }[]
  probe: Probe | null
}

const num = (r: PromInstantResult | undefined): number => {
  const v = Number(r?.value[1])
  return Number.isFinite(v) ? v : 0
}

function buildFlows(now: PromInstantResult[], day: PromInstantResult[], peerLabel: 'src' | 'dst'): GuestFlow[] {
  const inv = loadInventory()
  const map = new Map<string, GuestFlow>()
  const ensure = (m: Record<string, string>): GuestFlow => {
    const k = `${m[peerLabel]}|${m.dport}|${m.proto}`
    let f = map.get(k)
    if (!f) {
      f = { peer: resolveEndpoint(m[peerLabel], inv), dport: m.dport, proto: m.proto, nowBps: 0, bytes24h: 0, sentBytes24h: 0, recvBytes24h: 0 }
      map.set(k, f)
    }
    return f
  }
  for (const r of day) {
    const f = ensure(r.metric)
    const v = num(r)
    f.bytes24h += v
    if (r.metric.dir === 'out') f.sentBytes24h += v
    else f.recvBytes24h += v
  }
  for (const r of now) ensure(r.metric).nowBps += num(r)
  return Array.from(map.values())
    .filter((f) => f.bytes24h > 1024 || f.nowBps > 1)
    .sort((a, b) => b.bytes24h - a.bytes24h)
    .slice(0, 25)
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ vmid: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const vmid = Number((await params).vmid)
  if (!Number.isInteger(vmid) || vmid <= 0) return NextResponse.json({ error: 'bad vmid' }, { status: 400 })

  const inv = loadInventory()
  const node = inv.nodes.find((x) => x.vmid === vmid)
  const guests = get<ProxmoxGuest[]>('normal.guests')?.data
  const g = Array.isArray(guests) ? guests.find((x) => x.vmid === vmid) : undefined
  if (!node && !g) return NextResponse.json({ error: 'not found' }, { status: 404 })

  const type = (g?.type ?? node?.type ?? 'lxc') as 'lxc' | 'qemu'
  const id = `${type}/${vmid}`
  const ip = node?.ip ?? null
  const end = Math.floor(Date.now() / 1000)
  const start = end - 86400
  const safe = async <T,>(p: Promise<T>, fb: T): Promise<T> => p.catch(() => fb)

  const flowQ = (sel: string, win: string, fn: 'rate' | 'increase') =>
    `sum by (src, dst, dport, proto, dir) (${fn}(cmd_flow_bytes_total{${sel}}[${win}])) > 0`
  const [cfg, cpuH, memH, rxH, txH, outNow, outDay, inNow, inDay] = await Promise.all([
    safe(getGuestConfig(type, vmid), null),
    safe(queryRange(`pve_cpu_usage_ratio{id="${id}"}`, start, end, 600), []),
    safe(queryRange(`pve_memory_usage_bytes{id="${id}"} / pve_memory_size_bytes{id="${id}"}`, start, end, 600), []),
    safe(queryRange(`rate(pve_network_receive_bytes_total{id="${id}"}[10m])`, start, end, 600), []),
    safe(queryRange(`rate(pve_network_transmit_bytes_total{id="${id}"}[10m])`, start, end, 600), []),
    ip ? safe(query(flowQ(`src="${ip}"`, '2m', 'rate')), []) : Promise.resolve([]),
    ip ? safe(query(flowQ(`src="${ip}"`, '24h', 'increase')), []) : Promise.resolve([]),
    ip ? safe(query(flowQ(`dst="${ip}"`, '2m', 'rate')), []) : Promise.resolve([]),
    ip ? safe(query(flowQ(`dst="${ip}"`, '24h', 'increase')), []) : Promise.resolve([]),
  ])

  const byTs = new Map<number, GuestDetail['history'][number]>()
  const put = (rows: typeof cpuH, key: 'cpu' | 'mem' | 'rx' | 'tx') => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const cur = byTs.get(ts) ?? { ts, cpu: null, mem: null, rx: null, tx: null }
      const n = Number(v)
      cur[key] = Number.isFinite(n) ? n : null
      byTs.set(ts, cur)
    }
  }
  put(cpuH, 'cpu'); put(memH, 'mem'); put(rxH, 'rx'); put(txH, 'tx')

  const backups = (get<UnifiedBackup[]>('normal.backups')?.data ?? []) as UnifiedBackup[]
  const mine = Array.isArray(backups) ? backups.filter((b) => b.kind === 'vzdump' && b.vmid === vmid).sort((a, b) => b.ctime - a.ctime) : []

  const af = get<{ alerts?: { labels: Record<string, string>; annotations: Record<string, string>; startsAt: string }[] }>('normal.alertsFull')?.data
  // alerts of this machine: by its node_exporter instance (inventory or found by IP) or by the pve-exporter id
  const inst = nodeInstance(vmid)
  const alerts = (af?.alerts ?? [])
    .filter((a) => (inst && a.labels.instance === inst) || a.labels.id === id)
    .map((a) => ({ name: a.labels.alertname ?? '?', severity: a.labels.severity ?? '', summary: a.annotations.summary ?? '', since: a.startsAt }))

  const probes = get<ProbesSnapshot>('normal.probes')?.data
  const probe = node?.domain && probes && 'probes' in probes
    ? probes.probes.find((p) => p.target.replace(/^https?:\/\//, '').split('/')[0] === node.domain) ?? null
    : null

  const c = cfg ?? {}
  const n = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : Number(v))
  const detail: GuestDetail = {
    vmid,
    name: g?.name ?? node?.name ?? String(vmid),
    type,
    status: g?.status ?? node?.status ?? 'unknown',
    ip,
    vlan: node?.vlan ?? null,
    domain: node?.domain ?? null,
    live: {
      cpu: g?.cpu ?? null, cpus: g?.cpus ?? null, mem: g?.mem ?? null, maxmem: g?.maxmem ?? null,
      disk: g?.disk ?? null, maxdisk: g?.maxdisk ?? null, uptime: g?.uptime ?? null,
    },
    config: {
      cores: n(c.cores), memoryMb: n(c.memory), swapMb: n(c.swap),
      rootfs: (c.rootfs as string) ?? (c.scsi0 as string) ?? (c.virtio0 as string) ?? null,
      net0: (c.net0 as string) ?? null,
      onboot: c.onboot === undefined ? false : Number(c.onboot) === 1,
      ostype: (c.ostype as string) ?? null,
      tags: typeof c.tags === 'string' ? c.tags.split(/[;,]/).filter(Boolean) : [],
      unprivileged: c.unprivileged === undefined ? null : Number(c.unprivileged) === 1,
      features: (c.features as string) ?? null,
      description: typeof c.description === 'string' ? c.description.trim() || null : null,
    },
    history: Array.from(byTs.values()).sort((a, b) => a.ts - b.ts),
    outbound: buildFlows(outNow, outDay, 'dst'),
    inbound: buildFlows(inNow, inDay, 'src'),
    flowsNote: !ip ? 'no-ip' : outDay.length + inDay.length === 0 ? 'no-data' : 'ok',
    backup: mine[0] ? { name: mine[0].name, ctime: mine[0].ctime, size: mine[0].size } : null,
    backupCount: mine.length,
    alerts,
    probe,
  }
  return NextResponse.json(detail, { headers: { 'Cache-Control': 'no-store' } })
}
