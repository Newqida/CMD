// Servers that report through an agent: the list grouped by location, and one server's own figures.
//
// Metrics come from the hub's own store. Every series an agent pushes is stamped by the hub with `cmd_host`
// (see nginx + /api/agent/metrics), so that label — not `instance` — is what tells servers apart. A server
// whose node_exporter has not been set up yet simply has no numbers: null everywhere, never a zero.

import { query, queryRange } from '@/lib/collect/prom'
import { prometheusConfigured } from '@/lib/inventory'
import { listAgents, serverLabel } from '@/lib/agents'

export interface ServerSummary {
  id: string
  name: string            // what to show: the server's own name, or its hostname
  hostname: string
  named: boolean          // a name was given, so the hostname is worth showing in small print on its page
  location: string | null // null — the server has not been put in a location yet
  os: string | null
  version: string | null
  lastSeenAt: string | null
  revoked: boolean
  quiet: boolean          // nothing for over an hour: the server is off or cannot reach the hub
  cpu: number | null
  memUsed: number | null
  memTotal: number | null
  uptimeSec: number | null
}

export interface ServerLocation { name: string | null; servers: ServerSummary[] }

const QUIET_MS = 60 * 60 * 1000

/** host → value, from a query that aggregates by cmd_host. */
async function byHost(promql: string): Promise<Map<string, number>> {
  const out = new Map<string, number>()
  if (!prometheusConfigured()) return out
  try {
    for (const r of await query(promql)) {
      const host = r.metric.cmd_host
      const v = Number(r.value[1])
      if (host && Number.isFinite(v)) out.set(host, v)
    }
  } catch {
    // the store is unreachable: the list still shows the servers, just without figures
  }
  return out
}

const CPU_BY_HOST = '100 - avg by (cmd_host) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100'
const MEM_USED_BY_HOST = 'sum by (cmd_host) (node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)'
const MEM_TOTAL_BY_HOST = 'sum by (cmd_host) (node_memory_MemTotal_bytes)'
const UPTIME_BY_HOST = 'max by (cmd_host) (time() - node_boot_time_seconds)'

/** Every server that has ever enrolled, newest figures attached, grouped by location.
 *  Locations are sorted by name and the servers inside them by what they are called; servers with no
 *  location go last, under their own empty group. */
export async function listServers(): Promise<ServerLocation[]> {
  const [agents, cpu, memUsed, memTotal, uptime] = await Promise.all([
    listAgents(),
    byHost(CPU_BY_HOST), byHost(MEM_USED_BY_HOST), byHost(MEM_TOTAL_BY_HOST), byHost(UPTIME_BY_HOST),
  ])
  const now = Date.now()
  const summaries: ServerSummary[] = agents.map((a) => ({
    id: a.id,
    name: serverLabel(a),
    hostname: a.hostname,
    named: Boolean(a.name?.trim()),
    location: a.site?.trim() || null,
    os: a.os,
    version: a.version,
    lastSeenAt: a.lastSeenAt ? a.lastSeenAt.toISOString() : null,
    revoked: Boolean(a.revokedAt),
    quiet: !a.revokedAt && (!a.lastSeenAt || now - a.lastSeenAt.getTime() > QUIET_MS),
    cpu: cpu.get(a.hostname) ?? null,
    memUsed: memUsed.get(a.hostname) ?? null,
    memTotal: memTotal.get(a.hostname) ?? null,
    uptimeSec: uptime.get(a.hostname) ?? null,
  }))

  const groups = new Map<string, ServerSummary[]>()
  for (const s of summaries) {
    const key = s.location ?? ''
    const list = groups.get(key)
    if (list) list.push(s)
    else groups.set(key, [s])
  }
  return [...groups.entries()]
    .map(([name, servers]) => ({ name: name || null, servers: servers.slice().sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => Number(a.name === null) - Number(b.name === null) || (a.name ?? '').localeCompare(b.name ?? ''))
}

interface ServerFilesystem { mount: string; sizeBytes: number; usedBytes: number }
interface ServerPoint { ts: number; cpu: number | null; mem: number | null }

export interface ServerDetail extends ServerSummary {
  enrolledAt: string
  lastIp: string | null
  load1: number | null
  threads: number | null
  netInBps: number | null
  netOutBps: number | null
  filesystems: ServerFilesystem[]
  history: ServerPoint[]
  metricsSeen: boolean    // the store has at least one series for this server
}

const one = async (promql: string): Promise<number | null> => {
  if (!prometheusConfigured()) return null
  try {
    const v = Number((await query(promql))[0]?.value[1])
    return Number.isFinite(v) ? v : null
  } catch {
    return null
  }
}

/** Everything one server's page shows. Unknown id → null; no metrics yet → the facts without the figures. */
export async function getServer(id: string): Promise<ServerDetail | null> {
  const agents = await listAgents()
  const a = agents.find((x) => x.id === id)
  if (!a) return null
  const host = a.hostname.replace(/"/g, '')
  const sel = `{cmd_host="${host}"}`
  const now = Math.floor(Date.now() / 1000)
  const start = now - 24 * 60 * 60

  const [cpu, memUsed, memTotal, uptime, load1, threads, netIn, netOut, fsSize, fsAvail, cpuRange, memRange, up] = await Promise.all([
    one(`100 - avg(rate(node_cpu_seconds_total{cmd_host="${host}",mode="idle"}[5m])) * 100`),
    one(`node_memory_MemTotal_bytes${sel} - node_memory_MemAvailable_bytes${sel}`),
    one(`node_memory_MemTotal_bytes${sel}`),
    one(`time() - node_boot_time_seconds${sel}`),
    one(`node_load1${sel}`),
    one(`count(node_cpu_seconds_total{cmd_host="${host}",mode="idle"})`),
    one(`sum(rate(node_network_receive_bytes_total{cmd_host="${host}",device!~"lo|veth.*|docker.*"}[5m]))`),
    one(`sum(rate(node_network_transmit_bytes_total{cmd_host="${host}",device!~"lo|veth.*|docker.*"}[5m]))`),
    rows(`node_filesystem_size_bytes{cmd_host="${host}",fstype!~"tmpfs|overlay|squashfs|ramfs"}`),
    rows(`node_filesystem_avail_bytes{cmd_host="${host}",fstype!~"tmpfs|overlay|squashfs|ramfs"}`),
    range(`100 - avg(rate(node_cpu_seconds_total{cmd_host="${host}",mode="idle"}[5m])) * 100`, start, now),
    range(`node_memory_MemTotal_bytes${sel} - node_memory_MemAvailable_bytes${sel}`, start, now),
    one(`max(up${sel})`),
  ])

  const avail = new Map(fsAvail.map((r) => [r.mount, r.value]))
  const filesystems = fsSize
    .filter((r) => r.value > 0 && avail.has(r.mount))
    .map((r) => ({ mount: r.mount, sizeBytes: r.value, usedBytes: r.value - (avail.get(r.mount) ?? 0) }))
    .sort((x, y) => (x.mount === '/' ? -1 : y.mount === '/' ? 1 : x.mount.localeCompare(y.mount)))

  const byTs = new Map<number, ServerPoint>()
  for (const p of cpuRange) byTs.set(p.ts, { ts: p.ts, cpu: p.value, mem: null })
  for (const p of memRange) {
    const e = byTs.get(p.ts)
    if (e) e.mem = p.value
    else byTs.set(p.ts, { ts: p.ts, cpu: null, mem: p.value })
  }

  const list = await listServers()
  const summary = list.flatMap((l) => l.servers).find((s) => s.id === id)!
  return {
    ...summary,
    enrolledAt: a.enrolledAt.toISOString(),
    lastIp: a.lastIp,
    cpu, memUsed, memTotal, uptimeSec: uptime, load1, threads,
    netInBps: netIn, netOutBps: netOut,
    filesystems,
    history: [...byTs.values()].sort((x, y) => x.ts - y.ts),
    metricsSeen: up !== null || cpu !== null || memTotal !== null,
  }
}

async function rows(promql: string): Promise<{ mount: string; value: number }[]> {
  if (!prometheusConfigured()) return []
  try {
    return (await query(promql))
      .map((r) => ({ mount: r.metric.mountpoint ?? '', value: Number(r.value[1]) }))
      .filter((r) => r.mount && Number.isFinite(r.value))
  } catch {
    return []
  }
}

async function range(promql: string, start: number, end: number): Promise<{ ts: number; value: number }[]> {
  if (!prometheusConfigured()) return []
  try {
    const res = await queryRange(promql, start, end, 15 * 60)
    return (res[0]?.values ?? [])
      .map(([ts, v]) => ({ ts: Number(ts), value: Number(v) }))
      .filter((p) => Number.isFinite(p.ts) && Number.isFinite(p.value))
  } catch {
    return []
  }
}
