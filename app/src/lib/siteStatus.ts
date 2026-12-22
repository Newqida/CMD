// Site state for the Site page: what is connected, which modules have data, what is on the diagram
// and what is left to fill in by hand. Read-only: edits go into site.json or the site editor (see INSTALL.md).
import { moduleDef } from '@/modules/defs'
import { prisma } from '@/lib/prisma'
import { loadInventory, moduleOn, prometheusConfigured, prometheusAuth, MODULES, type ModuleName } from '@/lib/inventory'
import { TEMPLATES } from '@/lib/devices'
import { query, soleNodeInstance } from '@/lib/collect/prom'
import { get } from '@/lib/collect/store'
import { hasCredentials } from '@/lib/proxmox'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import { infraLocations, type InfraMachine } from '@/lib/infraLocations'
import { readSnapshots } from '@/lib/registry/snapshot'
import { baysOfTemplate, shelvesOf } from '@/lib/shelves'
import { ironServers, type IronServer } from '@/lib/ironServers'
import { COLLECTOR_QUIET_MS, LOCAL } from '@/lib/sources'
import { endpoint } from './collect/endpoints'

// module → an expression that must return at least one series (the same as in scripts/check-site.py)

export type ModuleState = 'ok' | 'noData' | 'off' | 'available'
export interface SiteStatus {
  level: 0 | 1 | 2
  /** `store` — what answers as the metric store: VictoriaMetrics, which CMD brings along, or a Prometheus of the site's own */
  connections: { id: 'proxmox' | 'prometheus' | 'loki' | 'alertmanager'; configured: boolean; ok: boolean | null; detail: string; store?: 'victoria' | 'prometheus' }[]
  /** who tells CMD about the site: the agents on the servers and what the collectors read over the network */
  feeds: { id: string; kind: 'agent' | 'proxmox' | 'snmp' | 'bmc' | 'exporter'; name: string; detail: string; ok: boolean; href: string }[]
  /** `from` — the servers and devices that send this by themselves. With any there is nothing to switch on or off */
  modules: { id: ModuleName; enabled: boolean; hasData: boolean | null; state: ModuleState; from: string[] }[]
  /** the servers whose iron is read: by whom, and whether their fans can be set */
  iron: IronServer[]
  rack: { device: string; title: string; kind: string; template: string; templateFound: boolean; items: Record<string, number>; reporting: boolean; href: string | null }[]
  todo: { id: 'rack' | 'gateway' | 'devices' | 'services' | 'cards' | 'instance'; done: boolean }[]
  counts: { guests: number; templates: number }
  /** servers that report by themselves: what they are is known from them, nothing to fill in */
  selfReported: { id: string; name: string; model: string | null; serial: string | null; place: string | null; deviceId: number | null }[]
}

async function reachable(url: string, path: string, auth?: { username: string; password: string }): Promise<boolean> {
  try {
    const headers = auth ? { Authorization: 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`).toString('base64') } : undefined
    const r = await fetch(url.replace(/\/$/, '') + path, { signal: AbortSignal.timeout(4000), cache: 'no-store', headers })
    return r.ok
  } catch { return false }
}

const storeKinds = new Map<string, 'victoria' | 'prometheus'>()
/** Both speak the same language and so are taken for one another; VictoriaMetrics says its name on its first page. */
async function storeKind(url: string, auth?: { username: string; password: string }): Promise<'victoria' | 'prometheus'> {
  const known = storeKinds.get(url)
  if (known) return known
  try {
    const headers = auth ? { Authorization: 'Basic ' + Buffer.from(`${auth.username}:${auth.password}`).toString('base64') } : undefined
    const r = await fetch(url.replace(/\/$/, '') + '/', { signal: AbortSignal.timeout(4000), cache: 'no-store', headers })
    const kind = /VictoriaMetrics/i.test((await r.text()).slice(0, 4000)) ? 'victoria' : 'prometheus'
    if (r.ok) storeKinds.set(url, kind)
    return kind
  } catch { return 'prometheus' }
}

/** What of a device is drawn live. Only what there is: a laptop without a fan sensor has no "fans 0". */
export function drawnItems(m: InfraMachine | undefined, kind: string | undefined, template: string): Record<string, number> {
  if (!m) return {}
  const nics = m.live?.nics ?? []
  const all: Record<string, number> = kind === 'switch'
    ? { ports: nics.length, portsUp: nics.filter((p) => p.up).length }
    : {
        bays: m.live || m.hw || m.bays ? baysOfTemplate(template).count : 0,
        disks: m.live?.disks.length || (m.bays ?? m.hw?.bays ?? []).filter((b) => b.disk).length,
        nics: nics.length, fans: m.hw?.fans.length ?? 0, psus: m.hw?.psus.length ?? 0,
      }
  return Object.fromEntries(Object.entries(all).filter(([k, v]) => v > 0 || (k === 'portsUp' && nics.length > 0)))
}

const AGENT_FRESH_MS = 2 * 3600_000

export async function collectSiteStatus(): Promise<SiteStatus> {
  const inv = loadInventory()
  const promOn = prometheusConfigured(inv)
  const promUrl = process.env.PROMETHEUS_URL || inv.prometheus.url
  const lokiUrl = process.env.LOKI_URL || inv.loki.url
  const amUrl = endpoint('alertmanager')?.url || process.env.ALERTMANAGER_URL || inv.alertmanager.url

  const guests = get<unknown[]>('normal.guests')
  const pveOk = hasCredentials() ? (guests ? !guests.stale && Array.isArray(guests.data) : null) : false
  const [promOk, lokiOk, amOk] = await Promise.all([
    promOn ? reachable(promUrl, '/-/healthy', prometheusAuth()) : Promise.resolve(false),
    lokiUrl ? reachable(lokiUrl, '/loki/api/v1/labels') : Promise.resolve(false),
    amUrl ? reachable(amUrl, '/-/healthy') : Promise.resolve(false),
  ])

  const [senders, snapshots, drawn] = await Promise.all([
    prisma.agent.findMany({ where: { revokedAt: null }, select: { id: true, hostname: true, name: true, os: true, lastSeenAt: true, tokenHash: true, isCollector: true, sourceSeenAt: true }, orderBy: { hostname: 'asc' } }).catch(() => []),
    readSnapshots().catch(() => []),
    infraLocations(() => true).then((l) => l.flatMap((x) => x.machines)).catch(() => [] as InfraMachine[]),
  ])
  const read = await prisma.source.findMany({
    where: { address: { not: { startsWith: LOCAL } } },
    select: { id: true, kind: true, name: true, node: true, address: true, status: true, hostId: true, collector: { select: { sourceSeenAt: true } } }, orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
  }).catch(() => [])
  const nameOfHost = new Map(senders.map((a) => [a.hostname, a.name?.trim() || a.hostname]))
  const nameOfId = new Map(senders.map((a) => [a.id, a.name?.trim() || a.hostname]))
  const fresh = (d: Date | null, ms: number) => Boolean(d && Date.now() - d.getTime() < ms)
  const feeds: SiteStatus['feeds'] = [
    // a server with no token of its own is read by a collector: it is in the list below, as a source
    ...senders.filter((a) => a.tokenHash).map((a) => ({
      id: a.id, kind: 'agent' as const, name: a.name?.trim() || a.hostname, detail: a.os ?? '', href: `/servers/${a.id}`,
      ok: fresh(a.lastSeenAt, AGENT_FRESH_MS) || (a.isCollector && fresh(a.sourceSeenAt, COLLECTOR_QUIET_MS)),
    })),
    ...read.map((x) => ({
      id: x.id, kind: x.kind as SiteStatus['feeds'][number]['kind'], detail: x.address,
      name: x.name || (x.hostId && nameOfId.get(x.hostId)) || x.node || x.address,
      href: x.kind === 'snmp' ? `/switches/${x.id}` : x.hostId ? `/servers/${x.hostId}` : '/settings?tab=sources',
      ok: (x.status === 'ok' || x.status === 'limited') && fresh(x.collector.sourceSeenAt, COLLECTOR_QUIET_MS),
    })),
  ]
  // who sends the iron's own figures without anything being set up on this page
  const hostsWith = async (expr: string) => (promOk ? await query(`count by (cmd_host) (${expr})`).catch(() => []) : [])
    .flatMap((r) => (r.metric.cmd_host ? [nameOfHost.get(r.metric.cmd_host) ?? r.metric.cmd_host] : [])).sort()
  const [ironHosts, smartHosts] = await Promise.all([
    hostsWith('{__name__=~"ipmi_temperature_celsius|ipmi_fan_speed_rpm",cmd_host!=""}'), hostsWith('smartctl_device{cmd_host!=""}'),
  ])
  const byThemselves: Partial<Record<ModuleName, string[]>> = {
    ipmi: ironHosts, smart: smartHosts,
    enclosure: [...new Map(snapshots.flatMap((s) => shelvesOf(s)).map((x) => [x.id, [x.vendor, x.model].filter(Boolean).join(' ')])).values()],
    switch: feeds.filter((x) => x.kind === 'snmp' && x.ok).map((x) => x.name),
  }

  const modules = await Promise.all(MODULES.map(async (id) => {
    const enabled = moduleOn(id, inv)
    const from = byThemselves[id] ?? []
    if (from.length) return { id, enabled, hasData: true, state: 'ok' as ModuleState, from }
    let hasData: boolean | null = null
    const def = moduleDef(id)
    const expr = def?.check
    if (expr) {
      if (promOk) { try { hasData = (await query(expr)).length > 0 } catch { hasData = null } } else hasData = false
    } else if (def?.env.length) hasData = def.env.every((k) => Boolean(process.env[k]))
    const state: ModuleState = enabled ? (hasData === false ? 'noData' : 'ok') : hasData ? 'available' : 'off'
    return { id, enabled, hasData, state, from }
  }))

  const hwE = get<HardwareSnapshot>('normal.hardware')
  const hw = hwE && !hwE.stale && hwE.data && 'servers' in hwE.data ? hwE.data : null
  // a device of the registry is drawn from what its agent or the collector says, the way Infrastructure draws it; the
  // labels of rack[].metrics matter only to a site that reads its iron through a Prometheus of its own
  const slugs = await prisma.device.findMany({ where: { slug: { in: (inv.rack ?? []).map((r) => r.device) } }, select: { id: true, slug: true } }).catch(() => [])
  const machineOf = new Map(slugs.map((d) => [d.slug, drawn.find((m) => m.key === `dev:${d.id}`)]))
  const rack = (inv.rack ?? []).map((r) => {
    const tpl = TEMPLATES[r.template]
    const machine = machineOf.get(r.device)
    const items: Record<string, number> = drawnItems(machine, tpl?.kind, r.template)
    if (hw && tpl && !Object.keys(items).length) {
      if (tpl.kind === 'server') {
        const d = hw.servers.find((x) => x.key === r.device)
        if (d) Object.assign(items, { bays: d.bays.length, disks: d.bays.filter((b) => b.disk).length, nics: d.nics.length, fans: d.fans.length, psus: d.psus.length })
      } else if (tpl.kind === 'shelf') {
        const d = hw.shelves.find((x) => x.key === r.device)
        if (d) Object.assign(items, { bays: d.bays.length, disks: d.bays.filter((b) => b.disk).length, fans: d.fans.length, psus: d.psus.length })
      } else {
        const d = hw.switches.find((x) => x.key === r.device)
        if (d) Object.assign(items, { ports: d.ports.length, portsUp: d.ports.filter((p) => p.up).length })
      }
    }
    return { device: r.device, title: r.title ?? (tpl ? `${tpl.vendor} ${tpl.model}` : r.device), kind: tpl?.kind ?? '?', template: r.template, templateFound: Boolean(tpl), items, reporting: machine?.reporting ?? false, href: machine?.href ?? null }
  })

  const servers = (inv.rack ?? []).filter((r) => TEMPLATES[r.template]?.kind === 'server')
  const hasHba = modules.find((m) => m.id === 'enclosure')?.enabled && (inv.rack ?? []).some((r) => TEMPLATES[r.template]?.kind === 'shelf')
  const reporters = await prisma.agent.findMany({
    where: { revokedAt: null },
    select: { id: true, hostname: true, name: true, site: true, chassisSerial: true, deviceId: true },
    orderBy: { hostname: 'asc' },
  }).catch(() => [])
  const bound = await prisma.device.findMany({
    where: { id: { in: reporters.map((a) => a.deviceId).filter((x): x is number => x !== null) } },
    select: { id: true, manufacturer: true, model: true, location: { select: { name: true } } },
  }).catch(() => [])
  const devOf = new Map(bound.map((d) => [d.id, d]))
  const selfReported: SiteStatus['selfReported'] = reporters.map((a) => {
    const dev = a.deviceId !== null ? devOf.get(a.deviceId) : undefined
    return {
      id: a.id, name: a.name?.trim() || a.hostname,
      model: [dev?.manufacturer, dev?.model].filter(Boolean).join(' ') || null,
      serial: a.chassisSerial, place: dev?.location?.name ?? a.site ?? null, deviceId: dev?.id ?? null,
    }
  })
  // a server in the registry by its own report counts as hardware on the diagram: nobody has to describe it
  const selfInRegistry = selfReported.some((r) => r.deviceId !== null)

  // with one server in the store an empty instance finds it by itself (collectors/hardware.ts)
  const sole = servers.some((r) => !r.metrics?.instance) && !inv.host.prometheusInstance ? await soleNodeInstance() : ''
  const todo: SiteStatus['todo'] = [
    { id: 'rack', done: rack.length > 0 || selfInRegistry },
    { id: 'instance', done: selfInRegistry || (servers.length > 0 && servers.every((r) => r.metrics?.instance || inv.host.prometheusInstance || sole)) },
    { id: 'devices', done: inv.devices.length > 0 },
    { id: 'gateway', done: inv.gateway.vmid > 0 || inv.gateway.ips.length > 0 },
    { id: 'services', done: inv.services.length > 0 },
    ...(hasHba ? [{ id: 'cards' as const, done: servers.some((r) => (r.cards ?? []).some((c) => (c.sasPorts ?? 0) > 0)) }] : []),
  ]
  const extra = modules.filter((m) => m.state === 'ok' && ['enclosure', 'switch', 'flows', 'gateway', 'security'].includes(m.id)).length
  // 0 — nothing to read yet; 1 — a data source answers (Proxmox or metrics); 2 — plus the hardware and
  // network collectors. The words for each level name what is really there (see `sources` below).
  const store = promOk ? await storeKind(promUrl, prometheusAuth()) : undefined
  const level: SiteStatus['level'] = !promOk && pveOk !== true ? 0 : extra > 0 ? 2 : 1

  const iron = await ironServers().catch(() => [] as IronServer[])
  return {
    level, iron,
    connections: [
      { id: 'proxmox', configured: hasCredentials(), ok: pveOk, detail: inv.host.name || inv.host.ip },
      { id: 'prometheus', configured: promOn, ok: promOn ? promOk : null, detail: promUrl, ...(store ? { store } : {}) },
      { id: 'loki', configured: Boolean(lokiUrl), ok: lokiUrl ? lokiOk : null, detail: lokiUrl },
      { id: 'alertmanager', configured: Boolean(amUrl), ok: amUrl ? amOk : null, detail: amUrl },
    ],
    feeds, modules, rack, todo, selfReported,
    // what Proxmox reports now, not what an old inventory.json once listed
    counts: { guests: guests && Array.isArray(guests.data) ? guests.data.length : 0, templates: Object.keys(TEMPLATES).length },
  }
}
