// Servers that report through an agent: the list grouped by location, and one server's own figures.
//
// Metrics come from the hub's own store. Every series an agent pushes is stamped by the hub with `cmd_host`
// (see nginx + /api/agent/metrics), so that label — not `instance` — is what tells servers apart. A server
// whose node_exporter has not been set up yet simply has no numbers: null everywhere, never a zero.

import { query, queryRange } from '@/lib/collect/prom'
import { readPower } from '@/lib/collect/collectors/sensors'
import { oneVoice } from '@/lib/ironVoice'
import { prometheusConfigured } from '@/lib/inventory'
import { listAgents, serverLabel } from '@/lib/agents'
import { listEvents, type AgentEventRow } from './agentEvents'
import { familyFor, serverQueries, FLEET_QUERIES } from './serverMetrics'
import { readSnapshots } from '@/lib/registry/snapshot'
import { guestHosts, PLATFORM } from '@/lib/guestHosts'
import { hasCredentials } from '@/lib/proxmox'

export interface ServerSummary {
  id: string
  /** the registry device this server is, when discovery has already made one */
  deviceId: number | null
  /** the site this server belongs to: one CMD may look after several */
  siteId: number | null
  siteName: string | null
  /** whose site this is, when one CMD looks after somebody else's as well */
  clientName: string | null
  name: string            // what to show: the server's own name, or its hostname
  hostname: string
  named: boolean          // a name was given, so the hostname is worth showing in small print on its page
  location: string | null // null — the server has not been put in a location yet
  os: string | null
  version: string | null
  /** not null when something else reports this host: what that collector is called */
  collectedBy: string | null
  lastSeenAt: string | null
  revoked: boolean
  quiet: boolean          // nothing for over an hour: the server is off or cannot reach the hub
  cpu: number | null
  memUsed: number | null
  memTotal: number | null
  uptimeSec: number | null
  /** this agent reads its site's sources */
  collector: boolean
  /** lxc, kvm, vmware…: a CT or a VM, not iron of its own */
  virt: string | null
  /** the machine it runs on, when known: another server's id, or "platform" for the machine CMD runs on */
  runsOn: { id: string; vmid: number | null; how: 'manual' | 'mac' } | null
  /** the CTs and VMs with an agent that run on this one */
  inside: InsideAgent[]
}

export interface ServerSite {
  siteId: number | null
  siteName: string | null
  clientName: string | null
  locations: ServerLocation[]
  health: SiteHealth
  /** CTs and VMs of this site that run on the machine CMD itself runs on: drawn inside its card */
  platformGuests: InsideAgent[]
}

/** A CT or a VM with an agent in it, drawn inside the card of the machine it runs on. */
export interface InsideAgent {
  id: string
  name: string
  vmid: number | null
  virt: string | null
  collector: boolean
  quiet: boolean
  revoked: boolean
}

/**
 * How a whole site is doing, in the few numbers that decide what to show.
 *
 * `unreachable` is the one that matters: when a site has servers and not one of them is reporting, the honest
 * thing to say is that the site is not answering — a link down, a tunnel closed, the power out — rather than
 * drawing a wall of identical warnings and leaving the reader to count them.
 */
export interface SiteHealth {
  servers: number
  reporting: number
  quiet: number
  revoked: number
  /** how many of them are read by a collector instead of reporting themselves */
  collected: number
  /** the most recent report from anywhere in this site */
  lastSeenAt: string | null
  unreachable: boolean
}

function healthOf(servers: ServerSummary[]): SiteHealth {
  const live = servers.filter((s) => !s.revoked)
  const reporting = live.filter((s) => !s.quiet).length
  const last = servers
    .map((s) => s.lastSeenAt)
    .filter((v): v is string => v !== null)
    .sort()
    .pop() ?? null
  return {
    servers: servers.length,
    reporting,
    quiet: live.length - reporting,
    revoked: servers.length - live.length,
    collected: servers.filter((s) => s.collectedBy !== null).length,
    lastSeenAt: last,
    unreachable: live.length > 0 && reporting === 0,
  }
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

/** The same figure asked in both metric families, merged: a Linux fleet and a Windows one in one list. */
async function byHostInBothFamilies(queries: string[]): Promise<Map<string, number>> {
  const maps = await Promise.all(queries.map(byHost))
  const out = new Map<string, number>()
  for (const m of maps) for (const [host, v] of m) out.set(host, v)
  return out
}

/** Every server that has ever enrolled, newest figures attached, grouped by location.
 *  Locations are sorted by name and the servers inside them by what they are called; servers with no
 *  location go last, under their own empty group. */
export async function listServers(): Promise<ServerLocation[]> {
  const [agents, cpu, memUsed, memTotal, uptime] = await Promise.all([
    listAgents(),
    byHostInBothFamilies(FLEET_QUERIES.cpuPct), byHostInBothFamilies(FLEET_QUERIES.memUsed),
    byHostInBothFamilies(FLEET_QUERIES.memTotal), byHostInBothFamilies(FLEET_QUERIES.uptime),
  ])
  const now = Date.now()
  const [hosts, snaps] = await Promise.all([guestHosts(agents).catch(() => new Map<string, never>()), readSnapshots()])
  const virtOf = new Map(snaps.map((s) => [s.host.hostname, s.host.virt ?? null]))
  const summaries: ServerSummary[] = agents.map((a) => ({
    id: a.id,
    deviceId: a.deviceId,
    siteId: a.siteRefId,
    siteName: a.siteRef?.name ?? null,
    clientName: a.siteRef?.client?.name ?? null,
    name: serverLabel(a),
    hostname: a.hostname,
    named: Boolean(a.name?.trim()),
    location: a.site?.trim() || null,
    os: a.os,
    version: a.version,
    collectedBy: a.collectorId ? a.collector?.name?.trim() || a.collector?.hostname || null : null,
    lastSeenAt: a.lastSeenAt ? a.lastSeenAt.toISOString() : null,
    revoked: Boolean(a.revokedAt),
    quiet: !a.revokedAt && (!a.lastSeenAt || now - a.lastSeenAt.getTime() > QUIET_MS),
    cpu: cpu.get(a.hostname) ?? null,
    memUsed: memUsed.get(a.hostname) ?? null,
    memTotal: memTotal.get(a.hostname) ?? null,
    uptimeSec: uptime.get(a.hostname) ?? null,
    collector: a.isCollector,
    virt: virtOf.get(a.hostname) ?? null,
    runsOn: hosts.get(a.id) ?? null,
    inside: [],
  }))
  const byId = new Map(summaries.map((s) => [s.id, s]))
  for (const s of summaries) {
    const host = s.runsOn && s.runsOn.id !== PLATFORM ? byId.get(s.runsOn.id) : undefined
    if (host) host.inside.push(insideOf(s))
  }

  return groupByLocation(summaries)
}

export const insideOf = (s: ServerSummary): InsideAgent => ({
  id: s.id, name: s.name, vmid: s.runsOn?.vmid ?? null, virt: s.virt, collector: s.collector, quiet: s.quiet, revoked: s.revoked,
})

/** The same servers as a map: site → its locations → the servers in them. A CT or a VM whose host is on the map
 *  too is drawn inside that host's card, not as a machine of its own; the site's health still counts it. */
export async function listServerSites(visible?: (siteId: number | null) => boolean): Promise<ServerSite[]> {
  const locations = await listServers()
  const flat = locations.flatMap((l) => l.servers)
  const allowed = visible ? flat.filter((s) => visible(s.siteId)) : flat
  const shown = new Set(allowed.map((s) => s.id))
  const folded = (s: ServerSummary) => Boolean(s.runsOn && (s.runsOn.id === PLATFORM || shown.has(s.runsOn.id)))
  const bySite = new Map<string, ServerSummary[]>()
  for (const s of allowed) {
    const key = s.siteId === null ? '' : String(s.siteId)
    const list = bySite.get(key)
    if (list) list.push(s)
    else bySite.set(key, [s])
  }
  return [...bySite.values()]
    .map((servers) => ({
      siteId: servers[0].siteId,
      siteName: servers[0].siteName,
      clientName: servers[0].clientName,
      locations: groupByLocation(servers.filter((s) => !folded(s)).map((s) => ({ ...s, inside: s.inside.filter((x) => shown.has(x.id)) }))),
      health: healthOf(servers),
      platformGuests: servers.filter((s) => s.runsOn?.id === PLATFORM).map(insideOf),
    }))
    .sort((a, b) => Number(a.siteId === null) - Number(b.siteId === null) || (a.siteName ?? '').localeCompare(b.siteName ?? ''))
}

function groupByLocation(summaries: ServerSummary[]): ServerLocation[] {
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

/** the chassis as its firmware describes it: what the person sees on the sticker */
export interface ServerChassis { vendor: string; model: string; serial: string }
interface ServerDisk { name: string; model: string; serial: string; sizeBytes: number; health: string | null }
interface ServerNic { name: string; mac: string; state: string }
/** one reading of a sensor: a temperature in °C or a fan in RPM, named as the firmware names it */
interface ServerSensor { name: string; value: number }
interface ServerGuest { id: string; name: string; running: boolean }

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
  // what the agent's own snapshot says about the iron — present whether or not metrics ever arrived
  chassis: ServerChassis | null
  /** lxc, kvm …: this is a part of a machine, and the figures are what was given to it; null — real iron */
  virt: string | null
  disks: ServerDisk[]
  nics: ServerNic[]
  // what the iron did and when, as the agent noticed it (lib/agentEvents.ts). Empty for a server that has
  // only ever sent one snapshot: there was nothing to compare it against yet.
  events: AgentEventRow[]
  // sensors and guests come from exporters the server scrapes itself; empty means nobody scrapes them
  temps: ServerSensor[]
  fans: ServerSensor[]
  powerW: number | null
  guests: ServerGuest[]
  /** a CT or a VM: the machines an admin may say it runs on, and what was said ('' — nothing, found by itself) */
  hostChoices: { id: string; name: string }[]
  runsOnSet: string
  /** the name of the machine it runs on, for the header */
  runsOnName: string | null
}

/** rows of one metric keyed by a label, e.g. the sensor name */
async function labelled(promql: string, label: string): Promise<ServerSensor[]> {
  if (!prometheusConfigured()) return []
  try {
    return oneVoice(await query(promql))
      .map((r) => ({ name: String(r.metric[label] ?? ''), value: Number(r.value[1]) }))
      .filter((r) => r.name !== '' && Number.isFinite(r.value))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch {
    return []
  }
}

/** The containers and VMs of a Proxmox host that scrapes pve_exporter itself; empty when nobody does. */
async function guestsOf(host: string): Promise<ServerGuest[]> {
  if (!prometheusConfigured()) return []
  try {
    const [info, up] = await Promise.all([
      query(`pve_guest_info{cmd_host="${host}"}`),
      query(`pve_up{cmd_host="${host}",id=~"lxc/.*|qemu/.*"}`),
    ])
    const running = new Map(up.map((r) => [String(r.metric.id ?? ''), Number(r.value[1]) === 1]))
    return info
      .map((r) => ({ id: String(r.metric.id ?? ''), name: String(r.metric.name ?? ''), running: running.get(String(r.metric.id ?? '')) ?? false }))
      .filter((g) => g.id !== '')
      .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))
  } catch {
    return []
  }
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

  // which exporter is on this machine decides every name below (lib/serverMetrics.ts)
  const q = serverQueries(a.hostname, familyFor(a.os))

  const [cpu, memUsed, memTotal, uptime, load1, threads, netIn, netOut, fsSize, fsAvail, cpuRange, memRange, up,
         temps, fans, powerW, guests, snapshots, events] = await Promise.all([
    one(q.cpuPct),
    one(q.memUsed),
    one(q.memTotal),
    one(q.uptime),
    // a Windows server has no load average: null, never a zero that would read as "idle"
    q.load1 ? one(q.load1) : Promise.resolve(null),
    one(q.threads),
    one(q.netIn),
    one(q.netOut),
    rows(q.fsSize, q.fsLabel),
    rows(q.fsAvail, q.fsLabel),
    range(q.cpuPct, start, now),
    range(q.memUsed, start, now),
    one(`max(up${sel})`),
    labelled(`ipmi_temperature_celsius${sel}`, 'name'),
    labelled(`ipmi_fan_speed_rpm${sel}`, 'name'),
    readPower(`cmd_host="${host}"`).then((p) => p.watts).catch(() => null),
    guestsOf(host),
    readSnapshots(),
    listEvents(id, 50),
  ])

  // the agent's own snapshot: the iron as the firmware describes it, which arrives even with no metrics at all
  const snap = snapshots.find((x) => x.host.hostname === a.hostname)
  const chassis = snap?.system && (snap.system.vendor || snap.system.model)
    ? { vendor: snap.system.vendor, model: snap.system.model, serial: snap.system.serial }
    : null
  const disks = (snap?.disks ?? []).map((d) => ({
    name: d.name, model: d.model, serial: d.serial, sizeBytes: d.sizeBytes, health: d.health ?? null,
  }))
  const nics = (snap?.interfaces ?? []).map((n) => ({ name: n.name, mac: n.mac, state: n.state }))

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
    chassis, virt: snap?.host.virt ?? null, disks, nics, events,
    temps, fans, powerW, guests,
    ...hostChoicesOf(a, agents, snapshots, summary),
  }
}

/** The machines a CT or a VM may run on: the iron of its own site, and the machine CMD runs on. */
function hostChoicesOf(
  a: { id: string; siteRefId: number | null; runsOnId: string | null },
  agents: { id: string; hostname: string; name: string | null; siteRefId: number | null; revokedAt: Date | null }[],
  snapshots: { host: { hostname: string; virt?: string } }[],
  summary: ServerSummary,
): Pick<ServerDetail, 'hostChoices' | 'runsOnSet' | 'runsOnName'> {
  const virt = new Set(snapshots.filter((s) => s.host.virt).map((s) => s.host.hostname))
  const iron = agents.filter((x) => x.id !== a.id && !x.revokedAt && !virt.has(x.hostname) && (a.siteRefId === null || x.siteRefId === a.siteRefId))
    .map((x) => ({ id: x.id, name: x.name?.trim() || x.hostname }))
  const choices = [...(hasCredentials() ? [{ id: PLATFORM, name: '' }] : []), ...iron]
  const on = summary.runsOn?.id
  const runsOnName = !on ? null : on === PLATFORM ? '' : (agents.find((x) => x.id === on)?.name?.trim() || agents.find((x) => x.id === on)?.hostname || null)
  return { hostChoices: summary.virt ? choices : [], runsOnSet: a.runsOnId ?? '', runsOnName }
}

/** Filesystems. The label that names one is the family's business: `mountpoint` on Linux, `volume` on Windows. */
async function rows(promql: string, label: 'mountpoint' | 'volume' = 'mountpoint'): Promise<{ mount: string; value: number }[]> {
  if (!prometheusConfigured()) return []
  try {
    return (await query(promql))
      .map((r) => ({ mount: r.metric[label] ?? '', value: Number(r.value[1]) }))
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
