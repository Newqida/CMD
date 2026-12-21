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
import { endpoint } from './collect/endpoints'

// module → an expression that must return at least one series (the same as in scripts/check-site.py)

export type ModuleState = 'ok' | 'noData' | 'off' | 'available'
export interface SiteStatus {
  level: 0 | 1 | 2
  connections: { id: 'proxmox' | 'prometheus' | 'loki' | 'alertmanager'; configured: boolean; ok: boolean | null; detail: string }[]
  modules: { id: ModuleName; enabled: boolean; hasData: boolean | null; state: ModuleState }[]
  rack: { device: string; title: string; kind: string; template: string; templateFound: boolean; items: Record<string, number> }[]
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

  const modules = await Promise.all(MODULES.map(async (id) => {
    const enabled = moduleOn(id, inv)
    let hasData: boolean | null = null
    const def = moduleDef(id)
    const expr = def?.check
    if (expr) {
      if (promOk) { try { hasData = (await query(expr)).length > 0 } catch { hasData = null } } else hasData = false
    } else if (def?.env.length) hasData = def.env.every((k) => Boolean(process.env[k]))
    const state: ModuleState = enabled ? (hasData === false ? 'noData' : 'ok') : hasData ? 'available' : 'off'
    return { id, enabled, hasData, state }
  }))

  const hwE = get<HardwareSnapshot>('normal.hardware')
  const hw = hwE && !hwE.stale && hwE.data && 'servers' in hwE.data ? hwE.data : null
  const rack = (inv.rack ?? []).map((r) => {
    const tpl = TEMPLATES[r.template]
    const items: Record<string, number> = {}
    if (hw && tpl) {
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
    return { device: r.device, title: r.title ?? (tpl ? `${tpl.vendor} ${tpl.model}` : r.device), kind: tpl?.kind ?? '?', template: r.template, templateFound: Boolean(tpl), items }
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
  const level: SiteStatus['level'] = !promOk && pveOk !== true ? 0 : extra > 0 ? 2 : 1

  return {
    level,
    connections: [
      { id: 'proxmox', configured: hasCredentials(), ok: pveOk, detail: inv.host.name || inv.host.ip },
      { id: 'prometheus', configured: promOn, ok: promOn ? promOk : null, detail: promUrl },
      { id: 'loki', configured: Boolean(lokiUrl), ok: lokiUrl ? lokiOk : null, detail: lokiUrl },
      { id: 'alertmanager', configured: Boolean(amUrl), ok: amUrl ? amOk : null, detail: amUrl },
    ],
    modules, rack, todo, selfReported,
    // what Proxmox reports now, not what an old inventory.json once listed
    counts: { guests: guests && Array.isArray(guests.data) ? guests.data.length : 0, templates: Object.keys(TEMPLATES).length },
  }
}
