// What stands where, for the Infrastructure page: every location with its racks and the machines in and
// around them. Two sources, merged so nothing found is left off the picture:
//
//   - the registry (Inventory): locations, racks, devices a person placed;
//   - the agents: every server that reports and is not bound to a registry device yet. It goes to the
//     location its invitation named (free text, "Ostrava") — matched to a registry location of the same
//     name when there is one, its own card when there is not — and is drawn by the shape its firmware
//     reports: a laptop as a laptop, a tower as a tower, both under the rack rather than in it.

import { prisma } from '@/lib/prisma'
import { readSnapshots, type ChassisKind } from '@/lib/registry/snapshot'
import { liveDisks, liveOf, type MachineLive } from '@/lib/rackDrawing'
import { TEMPLATES, templateForModel as templateFor, templatesForModel } from '@/lib/devices'
import { baysOfTemplate, deviceOfShelf, ownDisks, shelvesOf } from '@/lib/shelves'
import { linksNow, sensorsOf, shelfBays, type SensorHost } from '@/lib/infraSensors'
import type { HwBay, HwServer } from '@/lib/collect/collectors/hardware'
import { readSource } from '@/lib/sourceStore'
import { SILENT_MS } from '@/lib/serverPower'
import type { ReportedDevice } from '@/lib/registry/deviceReport'
import { facePorts } from '@/lib/sourceReadings'
import { deviceSlug } from '@/lib/registry/discovery'
import { readDeviceReports } from '@/lib/registry/deviceReport'
import { matchTemplate } from '@/lib/registry/matchTemplate'
import { agentStorage } from '@/lib/agentIron'
import { faceLayout } from '@/lib/face/auto'
import { shelfWires, switchWires, type LiveWire } from '@/lib/wires'
import { diskRoles } from '@/lib/collect/storageLayout'

export interface InfraMachine {
  key: string
  name: string
  /** registry role, or the shape an agent reported */
  role: string
  templateId: string | null
  /** in a rack at this U; null — under the rack, on the floor or a desk */
  rackId: number | null
  positionU: number | null
  face: string | null
  /** what to open on a click */
  href: string
  sub: string
  /** an agent reports for it */
  reporting: boolean
  /** what the agent's latest snapshot says about the iron: physical ports with their link, disks with health */
  live?: MachineLive
  /** the model comes in several versions and nobody has said which one this is: the templates to choose from */
  variants?: string[]
  /** the iron's sensors (ipmi_exporter, smartctl_exporter, node_exporter on that server): fans, watts, inlet
   *  temperature, supplies, every disk's SMART, port traffic — the same shape the single-site drawing reads */
  hw?: HwServer
  /** a disk shelf: its bays, each disk with the SMART its server reads */
  bays?: HwBay[]
  /** the cables this machine tells of itself: to its disk shelves, to the switch that hears it */
  wires?: LiveWire[]
  /** iron an agent reports from that is not in the registry yet: what it says about itself, to fill the form with */
  /** agentId — absent for a switch: no agent stands behind it; slug — the id a device read over the network must
   *  get to be known again */
  found?: { agentId?: string; slug?: string; vendor: string; model: string; serial: string; disks: number; nics: number }
}

export interface InfraRack { id: number; name: string; heightU: number }

export interface InfraLocation {
  key: string
  name: string
  kind: string
  /** the site (one CMD may look after several) this place belongs to; null — none set */
  siteId: number | null
  siteName: string | null
  racks: InfraRack[]
  machines: InfraMachine[]
}

const ROLE_OF_KIND: Record<ChassisKind, string> = { rack: 'server', tower: 'pc', desktop: 'pc', laptop: 'laptop', other: 'pc' }

/** an agent sends a snapshot every hour: two missed ones and it is silent */
const AGENT_FRESH_MS = 2 * 3600_000

const norm = (s: string) => s.trim().toLowerCase()

interface ReadSwitch { id: string; siteId: number; place: string; device: ReportedDevice; live: MachineLive; heard: { macs: string[]; medium?: 'rj45' | 'sfp' }[]; fresh: boolean }

/** The switches the sites' collectors read, by the slug and by the serial their device is recorded under: which ports
 *  have a link, in the order they are numbered on the front. */
async function readSwitches(): Promise<Map<string, ReadSwitch>> {
  const out = new Map<string, ReadSwitch>()
  for (const s of await prisma.source.findMany({ where: { kind: 'snmp', lastOkAt: { not: null } }, select: { id: true, siteId: true, lastOkAt: true, collector: { select: { site: true } } } })) {
    const d = await readSource(s.id)
    if (!d?.switch || !d.device) continue
    const one = {
      id: s.id, siteId: s.siteId, place: s.collector.site?.trim() ?? '', device: d.device,
      live: { nics: facePorts(d.switch.ports).map((p) => ({ name: [p.name, p.alias].filter(Boolean).join(' · '), up: p.up, ...(p.medium ? { medium: p.medium } : {}) })), disks: [], at: d.at },
      heard: facePorts(d.switch.ports).map((p) => ({ macs: d.switch?.learned[String(p.index)] ?? [], medium: p.medium })),
      fresh: Date.now() - (s.lastOkAt?.getTime() ?? 0) < 10 * 60_000,
    }
    out.set(`slug:${deviceSlug(d.device)}`, one)
    if (d.device.serial) out.set(`serial:${d.device.serial}`, one)
  }
  return out
}

/** the versions to choose from, while a person has not picked the template by hand */
const variantsOf = (model: string | null | undefined, picked: boolean): { variants?: string[] } => {
  const all = picked ? [] : templatesForModel(model)
  return all.length > 1 ? { variants: all } : {}
}


export async function infraLocations(visibleSite: (siteId: number | null) => boolean): Promise<InfraLocation[]> {
  const [locations, devices, agents, snapshots, sites, switches, bmcs, reports] = await Promise.all([
    prisma.location.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, siteId: true, racks: { orderBy: { name: 'asc' }, select: { id: true, name: true, heightU: true } } } }),
    prisma.device.findMany({
      where: { status: { not: 'decommissioned' } },
      select: { id: true, slug: true, serial: true, name: true, role: true, templateId: true, locationId: true, rackId: true, positionU: true, face: true, siteId: true, manufacturer: true, model: true, manualFields: true },
    }),
    prisma.agent.findMany({ where: { revokedAt: null }, select: { id: true, hostname: true, name: true, site: true, siteRefId: true, deviceId: true, lastSeenAt: true } }),
    readSnapshots(),
    prisma.site.findMany({ select: { id: true, name: true } }),
    readSwitches(),
    prisma.source.findMany({ where: { kind: 'bmc', hostId: { not: null }, address: { not: { startsWith: 'local:' } } }, select: { id: true, hostId: true, address: true, status: true, checkedAt: true } }),
    readDeviceReports(),
  ])
  const siteName = new Map(sites.map((x) => [x.id, x.name]))
  const siteOf = (id: number | null) => ({ siteId: id, siteName: id === null ? null : siteName.get(id) ?? null })

  const out = new Map<string, InfraLocation>()
  /** machine key → the host its agent reports as (cmd_host on its series) */
  const hostOfKey = new Map<string, string>()
  for (const l of locations) {
    if (!visibleSite(l.siteId)) continue
    out.set(`loc:${l.id}`, { key: `loc:${l.id}`, name: l.name, kind: l.kind, ...siteOf(l.siteId), racks: l.racks, machines: [] })
  }
  const byName = new Map([...out.values()].map((l) => [norm(l.name), l]))
  /** the location of that name, or a place known only from what servers say */
  const placeNamed = (where: string, site: number | null): InfraLocation => {
    const key = norm(where)
    let loc = byName.get(key) ?? out.get(`agent:${key}`)
    if (!loc) { loc = { key: `agent:${key}`, name: where, kind: 'city', ...siteOf(site), racks: [], machines: [] }; out.set(loc.key, loc); byName.set(key, loc) }
    return loc
  }

  const heard = (a: { lastSeenAt: Date | null } | undefined) => Boolean(a?.lastSeenAt && Date.now() - a.lastSeenAt.getTime() < AGENT_FRESH_MS)
  // a device a server answers for opens that server's page — its Proxmox, its CTs and VMs — not the record
  const agentOf = new Map(agents.filter((a) => a.deviceId !== null).map((a) => [a.deviceId as number, a]))
  const kindOf = new Map(snapshots.map((s) => [s.host.hostname, s.system?.kind]))
  const snapByHost = new Map(snapshots.map((s) => [s.host.hostname, s]))
  // a device set into a rack but not to a place stands where its rack stands
  const rackPlace = new Map(locations.flatMap((l) => l.racks.map((r) => [r.id, l.id] as const)))
  for (const d of devices) {
    const placeId = d.locationId ?? (d.rackId !== null ? rackPlace.get(d.rackId) ?? null : null)
    if (!visibleSite(d.siteId)) continue
    // a device with no place of its own, that a server answers for, stands where that server says it is
    const told = placeId === null ? agentOf.get(d.id)?.site?.trim() || '' : ''
    const loc = placeId !== null ? out.get(`loc:${placeId}`) : told ? placeNamed(told, d.siteId) : undefined
    if (!loc) continue
    const agentHost = agentOf.get(d.id)?.hostname
    if (agentHost) hostOfKey.set(`dev:${d.id}`, agentHost)
    const sw = agentOf.has(d.id) ? undefined : switches.get(`serial:${d.serial ?? ''}`) ?? switches.get(`slug:${d.slug}`)
    loc.machines.push({
      key: `dev:${d.id}`, name: d.name, role: kindOf.get(agentOf.get(d.id)?.hostname ?? '') === 'laptop' ? 'laptop' : d.role, templateId: d.templateId,
      rackId: d.rackId, positionU: d.rackId !== null ? d.positionU : null, face: d.face,
      href: agentOf.has(d.id) ? `/servers/${agentOf.get(d.id)?.id}` : sw ? `/switches/${sw.id}` : `/inventory/${d.id}`, sub: [d.manufacturer, d.model].filter(Boolean).join(' '),
      reporting: heard(agentOf.get(d.id)) || Boolean(sw?.fresh),
      ...(sw ? { live: sw.live } : {}),
      ...(agentOf.has(d.id) ? { live: liveOf(snapByHost.get(agentOf.get(d.id)?.hostname ?? '')) } : {}),
      ...variantsOf(d.model ?? snapByHost.get(agentOf.get(d.id)?.hostname ?? '')?.system?.model, d.manualFields.includes('templateId')),
    })
  }

  for (const a of agents) {
    if (a.deviceId !== null || !visibleSite(a.siteRefId)) continue   // already drawn as its registry device
    const snap = snapByHost.get(a.hostname)
    if (snap?.host.virt) continue   // a container or a VM is no iron: nothing to put in a rack
    const where = a.site?.trim() || ''
    const key = where ? norm(where) : ''
    let loc = key ? byName.get(key) : undefined
    if (!loc) {
      const k = `agent:${key}`
      loc = out.get(k)
      if (!loc) {
        loc = { key: k, name: where, kind: 'city', ...siteOf(a.siteRefId), racks: [], machines: [] }
        out.set(k, loc)
        if (key) byName.set(key, loc)
      }
    }
    const sys = snap?.system
    const templateId = templateFor(sys?.model)
    // a known rack model is a rack server even when the agent is too old to say so
    const kind: ChassisKind = sys?.kind ?? (templateId ? 'rack' : 'other')
    hostOfKey.set(`agent:${a.id}`, a.hostname)
    loc.machines.push({
      key: `agent:${a.id}`, name: a.name?.trim() || a.hostname, role: ROLE_OF_KIND[kind], templateId,
      rackId: null, positionU: null, face: null,
      href: `/servers/${a.id}`, sub: [sys?.vendor, sys?.model].filter(Boolean).join(' '),
      reporting: heard(a),
      live: liveOf(snap),
      found: { agentId: a.id, vendor: sys?.vendor ?? '', model: sys?.model ?? '', serial: sys?.serial ?? '', disks: snap ? ownDisks(snap).length : 0, nics: snap?.interfaces.length ?? 0 },
      ...variantsOf(sys?.model, false),
    })
  }

  // the disk shelves the servers see: beside their server, or where Inventory says they stand
  const shelfAsked: Parameters<typeof shelfBays>[0] = []
  const shelfMachines = new Map<InfraMachine, string>()
  const allShelves = snapshots.flatMap((s) => shelvesOf(s))
  const drawnShelves = new Set<string>()
  const wire = (key: string, w: LiveWire[]) => {
    const m = [...out.values()].flatMap((l) => l.machines).find((x) => x.key === key)
    if (m && w.length) m.wires = [...(m.wires ?? []), ...w]
  }
  for (const a of agents) {
    const snap = snapByHost.get(a.hostname)
    if (!snap || !visibleSite(a.siteRefId)) continue
    for (const shelf of shelvesOf(snap)) {
      if (drawnShelves.has(shelf.id)) continue   // on the cables of two servers it is still one shelf
      drawnShelves.add(shelf.id)
      const device = deviceOfShelf(shelf, allShelves, devices)
      const { first, count } = baysOfTemplate(device?.templateId ?? shelf.templateId)
      const live: MachineLive = { nics: [], disks: liveDisks(shelf.disks), at: snap.capturedAt }
      const reporting = heard(a)
      let m = device && [...out.values()].flatMap((l) => l.machines).find((x) => x.key === `dev:${device.id}`)
      if (m) Object.assign(m, { live, reporting, href: `/servers/${a.id}` })
      else if (!device) {
        const own = [`agent:${a.id}`, `dev:${a.deviceId}`]
        const loc = [...out.values()].find((l) => l.machines.some((x) => own.includes(x.key)))
        if (!loc) continue
        m = {
          key: `shelf:${shelf.id}`, name: [shelf.vendor, shelf.model].join(' '), role: 'storage', templateId: shelf.templateId,
          rackId: null, positionU: null, face: null, href: `/servers/${a.id}`, sub: [shelf.vendor, shelf.model].join(' '), reporting, live,
          found: { slug: shelf.slug, vendor: shelf.vendor, model: shelf.model, serial: '', disks: shelf.disks.length, nics: 0 },
        }
        loc.machines.push(m)
      }
      if (!m) continue
      shelfMachines.set(m, shelf.id)
      const tpl = m.templateId ? TEMPLATES[m.templateId] : undefined
      for (const key of [`agent:${a.id}`, `dev:${a.deviceId}`]) wire(key, shelfWires(shelf.paths, { key: m.key, name: m.name, rear: (tpl && faceLayout(tpl)?.rear) ?? [] }))
      shelfAsked.push({ key: shelf.id, host: a.hostname, disks: live.disks, firstBay: first, bayCount: count })
    }
  }

  // a switch somebody's collector reads and nobody has recorded yet: announced like a server that reports
  const known = new Set(devices.flatMap((d) => [`slug:${d.slug}`, ...(d.serial ? [`serial:${d.serial}`] : [])]))
  for (const sw of new Set(switches.values())) {
    const slug = deviceSlug(sw.device)
    if (known.has(`slug:${slug}`) || (sw.device.serial && known.has(`serial:${sw.device.serial}`)) || !visibleSite(sw.siteId)) continue
    known.add(`slug:${slug}`)   // one box entered under two addresses is still one box
    // it stands where the collector that reads it does, until Inventory says otherwise
    placeNamed(sw.place, sw.siteId).machines.push({
      key: `source:${sw.id}`, name: sw.device.name || sw.device.address, role: 'switch',
      templateId: matchTemplate(sw.device.vendor, sw.device.model)?.id ?? null,
      rackId: null, positionU: null, face: null,
      href: `/switches/${sw.id}`, sub: [sw.device.vendor, sw.device.model].filter(Boolean).join(' '),
      reporting: sw.fresh, live: sw.live,
      found: { slug, vendor: sw.device.vendor, model: sw.device.model, serial: sw.device.serial, disks: 0, nics: sw.live.nics.length },
    })
  }

  // the rest a collector found at its site and nobody has recorded: a UPS, a PDU, a router, the controller of a server
  // that has no agent
  for (const s of snapshots) if (s.system?.serial) known.add(`serial:${s.system.serial}`)
  for (const report of reports) for (const dev of report.devices) {
    const slug = deviceSlug(dev)
    if (known.has(`slug:${slug}`) || (dev.serial && known.has(`serial:${dev.serial}`)) || !visibleSite(report.siteId)) continue
    known.add(`slug:${slug}`)
    if (dev.serial) known.add(`serial:${dev.serial}`)
    placeNamed(agents.find((a) => a.id === report.collector)?.site?.trim() || '', report.siteId).machines.push({
      key: `report:${slug}`, name: dev.name || dev.address, role: dev.kind === 'bmc' ? 'server' : dev.kind,
      templateId: matchTemplate(dev.vendor, dev.model)?.id ?? null, rackId: null, positionU: null, face: null,
      href: '/inventory', sub: [dev.vendor, dev.model].filter(Boolean).join(' ') || dev.description, reporting: true,
      found: { slug, vendor: dev.vendor, model: dev.model, serial: dev.serial, disks: 0, nics: 0 },
    })
  }

  // the switch says who is on which of its ports
  const reported = [...hostOfKey].flatMap(([key, host]) => { const snap = snapByHost.get(host); return snap ? [{ key, snap }] : [] })
  for (const sw of new Set(switches.values())) {
    const at = [...out.values()].flatMap((l) => l.machines).find((m) => m.live === sw.live)
    if (at) for (const x of switchWires({ key: at.key, name: at.name, ports: sw.heard }, reported)) wire(x.from, [x.wire])
  }

  // a snapshot is an hour old at worst; what the machine counts all the time says which cables are in now
  const links = await linksNow([...hostOfKey.values()])
  for (const l of out.values()) for (const m of l.machines) {
    const now = links.get(hostOfKey.get(m.key) ?? '')
    if (now && m.live) m.live = { ...m.live, nics: m.live.nics.map((x) => ({ ...x, up: now.get(x.name) ?? x.up })) }
  }

  // a server that fell reports nothing about it, its controller does: what is off is not drawn as running
  const off = new Set<string>()
  await Promise.all(bmcs.map(async (b) => {
    if (b.status !== 'ok' || Date.now() - (b.checkedAt?.getTime() ?? 0) > SILENT_MS || (await readSource(b.id))?.bmc?.power !== false) return
    const host = agents.find((a) => a.id === b.hostId)?.hostname
    if (host) off.add(host)
  }))
  for (const l of out.values()) for (const m of l.machines) if (off.has(hostOfKey.get(m.key) ?? '')) m.reporting = false

  // the sensors of the servers that report, asked for all of them at once
  const asked: SensorHost[] = []
  const machineOfHost = new Map<string, InfraMachine>()
  for (const l of out.values()) for (const m of l.machines) {
    const host = hostOfKey.get(m.key)
    const tpl = m.templateId ? TEMPLATES[m.templateId] : undefined
    if (!host || !tpl || tpl.kind !== 'server') continue
    const { first, count } = baysOfTemplate(m.templateId)
    asked.push({ host, live: m.live, nicPrefix: tpl.back.nics.prefix, firstBay: first, bayCount: count })
    machineOfHost.set(host, m)
  }
  const [sensors, bays] = await Promise.all([sensorsOf(asked), shelfBays(shelfAsked)])
  for (const [host, hw] of sensors) {
    const m = machineOfHost.get(host)
    if (!m) continue
    m.hw = hw
    if (off.has(host)) hw.powerOn = false
    // its management controller, when the collector reads it
    const bmc = bmcs.find((b) => b.hostId === agents.find((a) => a.hostname === host)?.id)
    if (bmc) hw.bmc = { ip: bmc.address, reachable: bmc.status === 'ok' && Date.now() - (bmc.checkedAt?.getTime() ?? 0) < 25 * 60_000, nicMode: '' }
  }
  for (const [m, key] of shelfMachines) m.bays = bays.get(key)
  await fillRoles([...[...sensors.values()].flatMap((hw) => hw.bays), ...[...bays.values()].flat()], agents)

  // places with something in them first, then by name; an empty registry location still shows, it is real
  return [...out.values()].sort((x, y) =>
    Number(y.machines.length > 0 || y.racks.length > 0) - Number(x.machines.length > 0 || x.racks.length > 0)
    || x.name.localeCompare(y.name))
}

/** A disk whose SMART comes without a pool (a server read by the collector, or one with no smartctl_exporter):
 *  its role from the storage layout of that server's Proxmox, so the bay is coloured like the others. */
async function fillRoles(all: HwBay[], agents: { id: string; hostname: string }[]): Promise<void> {
  const hosts = new Set(all.flatMap((b) => (b.disk && !b.disk.role && b.disk.serial ? [b.disk.host] : [])))
  await Promise.all([...hosts].map(async (host) => {
    const agent = agents.find((a) => a.hostname === host)
    const layout = agent ? await agentStorage(agent).catch(() => null) : null
    if (!layout) return
    const roles = diskRoles(layout)
    for (const b of all) if (b.disk && b.disk.host === host && !b.disk.role) b.disk.role = roles.get(b.disk.serial) ?? ''
  }))
}
