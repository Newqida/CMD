// Discovery for the equipment registry (docs/INVENTORY-PLAN.md, phase I3): what CMD sees on its own, compared
// with what is recorded.
//   disks   — enclosure bays and server backplanes (hardware collector), the Proxmox host disk list; by serial
//   cables  — the switch FDB: a port that learned exactly one MAC, and that MAC is an interface in the registry
// Every observation is kept in `discoveries` (first/last seen). Proposals are computed from them:
//   new       — seen, not recorded (a disk → a component of the device in that bay)
//   mismatch  — recorded elsewhere (another bay or device, or the cable goes to another switch port)
//   missing   — a recorded disk of a monitored device not seen for MISSING_DAYS → status "removed"
// Mode (setting registryAutoFill): "auto" applies proposals at once (journal actor "discovery:<source>"),
// "manual" leaves them for review. Never: deleting anything, changing a field a person edited (manualFields),
// touching a manual cable.
import { matchTemplate } from './matchTemplate'
import { prisma } from '@/lib/prisma'
import { boundDeviceSlugs } from '@/lib/agentIdentity'
import { get } from '@/lib/collect/store'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import { listPhysicalDisks, hasCredentials } from '@/lib/proxmox'
import { serverTargets } from '@/lib/servers'
import { createRecord, updateRecord } from './store'
import { normMac } from './fields'
import { refreshRegistrySite } from './siteView'
import { readSnapshots, VIRTUAL_DISK } from './snapshot'
import { readDeviceReports, type ReportedDevice } from './deviceReport'
import { readSource } from '@/lib/sourceStore'
import { baysOfTemplate, deviceOfShelf, ownDisks, shelvesOf } from '@/lib/shelves'
import { facePorts } from '@/lib/sourceReadings'
import { loadInventory } from '@/lib/inventory'

const MISSING_DAYS = 3
export type AutoFill = 'auto' | 'manual'

export interface Proposal {
  key: string                    // stable id: kind|source|object key
  type: 'new' | 'mismatch' | 'missing'
  source: string
  summary: string
  apply: { action: 'create' | 'update'; entity: 'component' | 'cable' | 'interface' | 'device'; id?: number; data: Record<string, unknown>; ensurePort?: { deviceId: number; name: string } }
}

interface DiskSeen { serial: string; model: string; wwn?: string; sizeBytes?: number; device: string; slot: string; source: string }
interface FdbSeen { mac: string; switchKey: string; port: number; ip: string }
interface NicSeen { mac: string; name: string; device: string; source: string }


// what a collector calls a box → the role the registry records. 'bmc' has no role of its own: a BMC is the
// management side of a server, and the person decides which server that is.
const ROLE_OF: Record<ReportedDevice['kind'], string> = {
  bmc: 'server', switch: 'switch', ups: 'ups', pdu: 'pdu', router: 'router', other: 'other',
}

/** A collected device is addressed by what identifies it: its serial when it has one, its address otherwise. */
export function deviceSlug(dev: ReportedDevice): string {
  const base = dev.serial || dev.name || dev.address
  return `${dev.kind}-${base}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
}

export async function autoFillMode(): Promise<AutoFill> {
  const row = await prisma.appSetting.findUnique({ where: { key: 'registryAutoFill' } })
  return row?.value === 'auto' ? 'auto' : 'manual'
}

/** what the collectors currently see */
async function observe(): Promise<{ disks: DiskSeen[]; fdb: FdbSeen[]; nics: NicSeen[] }> {
  const disks: DiskSeen[] = []
  const fdb: FdbSeen[] = []
  const nics: NicSeen[] = []
  const hw = get<HardwareSnapshot>('normal.hardware')?.data
  if (hw && 'servers' in hw) {
    for (const s of [...hw.servers, ...hw.shelves]) {
      for (const b of s.bays) {
        if (b.disk?.serial) disks.push({ serial: b.disk.serial.trim(), model: b.disk.model, sizeBytes: b.disk.capacityBytes ?? undefined, device: s.key, slot: `bay ${b.bay}`, source: 'enclosure' })
      }
    }
    for (const sw of hw.switches) {
      for (const p of sw.ports) {
        if (p.devices.length === 1) fdb.push({ mac: normMac(p.devices[0].mac), switchKey: sw.key, port: p.port, ip: p.devices[0].ip })
      }
    }
  }
  // the switches the sites' collectors read (lib/sources.ts): the same table, from the switch itself
  const recorded = await prisma.device.findMany({ where: { serial: { not: null } }, select: { slug: true, serial: true } })
  for (const src of await prisma.source.findMany({ where: { kind: 'snmp', lastOkAt: { gt: new Date(Date.now() - 3600_000) } }, select: { id: true } })) {
    const s = await readSource(src.id)
    if (!s?.switch || !s.device) continue
    const switchKey = (s.device.serial && recorded.find((d) => d.serial === s.device?.serial)?.slug) || deviceSlug(s.device)
    // a port is known in Inventory by its place on the front, as the single-site collector counts them
    facePorts(s.switch.ports).forEach((p, i) => {
      const macs = s.switch?.learned[String(p.index)] ?? []
      if (macs.length === 1) fdb.push({ mac: normMac(macs[0]), switchKey, port: i + 1, ip: '' })
    })
  }
  // the host's own disks from Proxmox (behind a RAID controller they are missing here — SMART/bays cover those)
  if (hasCredentials()) {
    const host = serverTargets().find((x) => x.isHost)?.device
    if (host) {
      const seen = new Set(disks.map((d) => d.serial))
      for (const d of await listPhysicalDisks().catch(() => [])) {
        if (d.serial && !seen.has(d.serial) && !VIRTUAL_DISK.test(d.model)) disks.push({ serial: d.serial.trim(), model: d.model, wwn: d.wwn || undefined, sizeBytes: d.size, device: host, slot: d.devpath, source: 'proxmox' })
      }
    }
  }
  // host snapshots (deploy/host/cmd-sync): NICs and disks of the device named in the snapshot, or the device whose
  // id is the host name, or the monitored host server when the snapshot comes from it
  const hostName = loadInventory().host.name
  const hostDevice = serverTargets().find((x) => x.isHost)?.device
  // A server that bound itself to its registry device by serial (lib/agentIdentity.ts) says which device
  // its disks and cards belong to, and says it better than a hostname guess. CMD_DEVICE still wins where
  // somebody set it: a person's decision outranks a match.
  const bound = await boundDeviceSlugs()
  const seenSerials = new Set(disks.map((d) => d.serial))
  const snapshots = await readSnapshots()
  const shelves = snapshots.flatMap((s) => shelvesOf(s))
  const storage = shelves.length ? await prisma.device.findMany({ where: { role: 'storage' }, select: { slug: true, role: true, model: true, templateId: true } }) : []
  for (const s of snapshots) {
    const device = s.host.device || bound.get(s.host.hostname)
      || (s.host.hostname === hostName && hostDevice ? hostDevice : s.host.hostname)
    for (const i of s.interfaces) nics.push({ mac: i.mac, name: i.name, device, source: 'snapshot' })
    // a disk belongs to the box it stands in: the server, or a shelf on its cable
    const boxes = [{ device, first: null as number | null, disks: ownDisks(s) }, ...shelvesOf(s).map((x) => {
      const known = deviceOfShelf(x, shelves, storage)
      return { device: known?.slug ?? x.slug, first: baysOfTemplate(known?.templateId ?? x.templateId).first as number | null, disks: x.disks }
    })]
    for (const box of boxes) for (const d of box.disks) {
      if (!d.serial || VIRTUAL_DISK.test(d.model) || seenSerials.has(d.serial)) continue
      seenSerials.add(d.serial)
      disks.push({ serial: d.serial, model: d.model, wwn: d.wwn || undefined, sizeBytes: d.sizeBytes || undefined, device: box.device, slot: box.first !== null && d.at !== undefined ? `bay ${box.first + d.at}` : d.name, source: 'snapshot' })
    }
  }
  return { disks, fdb, nics }
}

/** records observations, then compares them with the registry; `apply` (the collector only) lets the automatic
 *  mode act — a page view never changes the registry */
export async function runDiscovery(opts: { apply: boolean } = { apply: false }): Promise<{ proposals: Proposal[]; applied: number; mode: AutoFill }> {
  const { disks, fdb, nics } = await observe()
  const now = new Date()
  for (const d of disks) await prisma.discovery.upsert({
    where: { source_kind_key: { source: d.source, kind: 'disk', key: d.serial } },
    create: { source: d.source, kind: 'disk', key: d.serial, data: { ...d } },
    update: { data: { ...d }, lastSeenAt: now },
  })
  for (const n of nics) await prisma.discovery.upsert({
    where: { source_kind_key: { source: n.source, kind: 'interface', key: n.mac } },
    create: { source: n.source, kind: 'interface', key: n.mac, data: { ...n } },
    update: { data: { ...n }, lastSeenAt: now },
  })
  for (const f of fdb) await prisma.discovery.upsert({
    where: { source_kind_key: { source: 'switch', kind: 'fdb', key: f.mac } },
    create: { source: 'switch', kind: 'fdb', key: f.mac, data: { ...f } },
    update: { data: { ...f }, lastSeenAt: now },
  })

  const proposals = await propose(disks, fdb, nics)
  const mode = await autoFillMode()
  let applied = 0
  if (mode === 'auto' && opts.apply) {
    for (const p of proposals) {
      try { await applyProposal(p); applied++ } catch { /* left as a proposal; shown on the Discovered tab */ }
    }
  }
  return { proposals: applied ? await propose(disks, fdb, nics) : proposals, applied, mode }
}

async function propose(disks: DiskSeen[], fdb: FdbSeen[], nics: NicSeen[]): Promise<Proposal[]> {
  const out: Proposal[] = []
  const [devices, comps, ifaces, cables, ignored] = await Promise.all([
    prisma.device.findMany({ select: { id: true, slug: true, name: true, serial: true, monitored: true, role: true, model: true, templateId: true } }),
    prisma.component.findMany({ where: { kind: 'disk' } }),
    prisma.interface.findMany({ select: { id: true, deviceId: true, name: true, mac: true } }),
    prisma.cable.findMany(),
    prisma.discovery.findMany({ where: { state: 'ignored' }, select: { source: true, kind: true, key: true } }),
  ])
  const skip = new Set(ignored.map((x) => `${x.kind}|${x.source}|${x.key}`))
  const bySlug = new Map(devices.map((d) => [d.slug, d]))
  const byId = new Map(devices.map((d) => [d.id, d]))

  // A server that reports through an agent but has no device in the registry: propose the device itself.
  // Without it nothing else from its snapshot can be offered — a disk needs a device to belong to — so this
  // is what turns an enrolled server into equipment on the shelf. The name is the one people gave the server.
  const agentRows = await prisma.agent.findMany({ select: { id: true, hostname: true, name: true, site: true } })
  const agentNames = new Map(agentRows.map((a) => [a.hostname, a.name?.trim() || '']))
  // the place a server reports from, when the registry has a location of that name: the device stands there
  const places = await prisma.location.findMany({ select: { id: true, name: true } })
  const placeOf = new Map(agentRows.map((a) => [a.hostname, places.find((l) => a.site && l.name.trim().toLowerCase() === a.site.trim().toLowerCase())?.id ?? null]))
  /** a device stands where the collector that saw it stands */
  const collectorHost = new Map(agentRows.map((a) => [a.id, a.hostname]))
  const boundSlugs = await boundDeviceSlugs()
  for (const snap of await readSnapshots()) {
    if (snap.host.virt) continue   // a container or a VM is no iron
    // a server already bound to a device needs no proposal to create one
    const slug = snap.host.device || boundSlugs.get(snap.host.hostname) || snap.host.hostname
    if (bySlug.has(slug)) continue
    if (skip.has(`device|snapshot|${slug}`)) continue
    const sys = snap.system
    const name = agentNames.get(snap.host.hostname) || snap.host.hostname
    const chassis = sys ? [sys.vendor, sys.model, sys.serial].filter(Boolean).join(' ') : ''
    // a drawing for the model, so the device does not arrive as a blank block; the summary names it, because
    // one model may have several variants and only the person knows which one is in the rack
    const tpl = matchTemplate(sys?.vendor, sys?.model)
    out.push({
      key: `device|snapshot|${slug}`, type: 'new', source: 'snapshot',
      summary: [chassis ? `${name}: ${chassis}` : name, tpl ? `→ ${tpl.template.model ?? tpl.id}` : ''].filter(Boolean).join(' '),
      apply: { action: 'create', entity: 'device', data: {
        slug, name, role: sys?.kind === 'laptop' || sys?.kind === 'desktop' ? 'pc' : 'server', status: 'active', monitored: true,
        locationId: placeOf.get(snap.host.hostname) ?? null,
        manufacturer: sys?.vendor || null, model: sys?.model || null, serial: sys?.serial || null,
        templateId: tpl?.id ?? null,
      } },
    })
  }

  // A disk shelf on a server's cable. It cannot report itself, so the server that sees it speaks for it.
  const snapshots = await readSnapshots()
  const shelves = snapshots.flatMap((s) => shelvesOf(s))
  const offered = new Set<string>()
  for (const snap of snapshots) for (const shelf of shelvesOf(snap)) {
    if (offered.has(shelf.slug) || skip.has(`device|snapshot|${shelf.slug}`) || deviceOfShelf(shelf, shelves, devices)) continue
    offered.add(shelf.slug)
    const name = [shelf.vendor, shelf.model].join(' ')
    out.push({
      key: `device|snapshot|${shelf.slug}`, type: 'new', source: 'snapshot', summary: `${name} ← ${agentNames.get(snap.host.hostname) || snap.host.hostname}`,
      apply: { action: 'create', entity: 'device', data: {
        slug: shelf.slug, name, role: 'storage', status: 'active', monitored: true, manufacturer: shelf.vendor || null, model: shelf.model || null,
        templateId: shelf.templateId, locationId: placeOf.get(snap.host.hostname) ?? null,
      } },
    })
  }

  // What a collector saw at its site that is not a server: a BMC, a switch, a UPS, a PDU. Such a box cannot
  // report itself and nobody is going to type it in twice, so it is offered the same way a server is — as a
  // device to record, named the way it names itself.
  for (const report of await readDeviceReports()) {
    for (const dev of report.devices) {
      const slug = deviceSlug(dev)
      // recorded already, under a name a person gave it: the serial says it is the same box
      if (bySlug.has(slug) || (dev.serial && devices.some((d) => d.serial === dev.serial))) continue
      if (skip.has(`device|collector|${slug}`)) continue
      const tpl = matchTemplate(dev.vendor, dev.model)
      const what = [dev.vendor, dev.model, dev.serial].filter(Boolean).join(' ') || dev.description
      out.push({
        key: `device|collector|${slug}`, type: 'new', source: 'collector',
        summary: [dev.name || dev.address, what].filter(Boolean).join(': '),
        apply: { action: 'create', entity: 'device', data: {
          slug, name: dev.name || dev.address, role: ROLE_OF[dev.kind], status: 'active', monitored: false,
          manufacturer: dev.vendor || null, model: dev.model || null, serial: dev.serial || null,
          templateId: tpl?.id ?? null, locationId: placeOf.get(collectorHost.get(report.collector) ?? '') ?? null,
          ...(report.siteId !== null ? { siteId: report.siteId } : {}),
        } },
      })
    }
  }

  for (const d of disks) {
    if (skip.has(`disk|${d.source}|${d.serial}`)) continue
    const dev = bySlug.get(d.device)
    if (!dev) continue      // the device itself is not in the registry yet
    const c = comps.find((x) => x.serial === d.serial && x.status !== 'removed')
    if (!c) {
      out.push({ key: `disk|${d.source}|${d.serial}`, type: 'new', source: d.source, summary: `${dev.name} · ${d.slot}: ${d.model} ${d.serial}`,
        apply: { action: 'create', entity: 'component', data: { deviceId: dev.id, kind: 'disk', slot: d.slot, model: d.model || null, serial: d.serial, wwn: d.wwn ?? null, sizeBytes: d.sizeBytes ?? null, status: 'active' } } })
    } else if (c.deviceId !== dev.id || c.slot !== d.slot) {
      if (c.manualFields.includes('slot') && c.deviceId === dev.id) continue   // a person set this slot
      out.push({ key: `disk|${d.source}|${d.serial}`, type: 'mismatch', source: d.source,
        summary: `${d.serial}: ${byId.get(c.deviceId)?.name ?? '?'} · ${c.slot ?? '—'} → ${dev.name} · ${d.slot}`,
        apply: { action: 'update', entity: 'component', id: c.id, data: { deviceId: dev.id, slot: d.slot } } })
    }
  }

  // interfaces seen on a device (by MAC) that the registry does not have
  for (const n of nics) {
    if (skip.has(`interface|${n.source}|${n.mac}`)) continue
    const dev = bySlug.get(n.device)
    if (!dev || ifaces.some((i) => i.mac === n.mac)) continue
    const taken = ifaces.some((i) => i.deviceId === dev.id && i.name === n.name)
    out.push({ key: `interface|${n.source}|${n.mac}`, type: taken ? 'mismatch' : 'new', source: n.source, summary: `${dev.name} · ${n.name}: ${n.mac}`,
      apply: taken
        ? { action: 'update', entity: 'interface', id: ifaces.find((i) => i.deviceId === dev.id && i.name === n.name)?.id, data: { mac: n.mac } }
        : { action: 'create', entity: 'interface', data: { deviceId: dev.id, name: n.name, kind: 'ethernet', mac: n.mac, ips: [] } } })
  }

  // missing: recorded disks of monitored devices, not seen by any source for MISSING_DAYS
  const seenRecently = new Set((await prisma.discovery.findMany({
    where: { kind: 'disk', lastSeenAt: { gt: new Date(Date.now() - MISSING_DAYS * 86_400_000) } }, select: { key: true },
  })).map((x) => x.key))
  for (const c of comps) {
    if (!c.serial || c.status === 'removed' || !byId.get(c.deviceId)?.monitored || seenRecently.has(c.serial)) continue
    if (skip.has(`missing|registry|${c.serial}`)) continue
    out.push({ key: `missing|registry|${c.serial}`, type: 'missing', source: 'registry', summary: `${byId.get(c.deviceId)?.name ?? '?'} · ${c.slot ?? '—'}: ${c.serial}`,
      apply: { action: 'update', entity: 'component', id: c.id, data: { status: 'removed' } } })
  }

  // cables from the switch FDB
  for (const f of fdb) {
    if (skip.has(`fdb|switch|${f.mac}`)) continue
    const sw = bySlug.get(f.switchKey)
    const end = ifaces.find((i) => i.mac === f.mac)
    if (!sw || !end || end.deviceId === sw.id) continue
    const portName = `port${f.port}`
    const swPort = ifaces.find((i) => i.deviceId === sw.id && i.name === portName)
    const cable = cables.find((c) => c.aInterfaceId === end.id || c.bInterfaceId === end.id)
    const label = `${byId.get(end.deviceId)?.name ?? '?'} · ${end.name} ↔ ${sw.name} · ${portName}`
    if (!cable) {
      if (swPort && cables.some((c) => c.aInterfaceId === swPort.id || c.bInterfaceId === swPort.id)) continue
      out.push({ key: `fdb|switch|${f.mac}`, type: 'new', source: 'switch', summary: label,
        apply: { action: 'create', entity: 'cable', data: { aInterfaceId: end.id, kind: 'copper', status: 'connected', source: 'discovered', lastSeenAt: new Date() }, ensurePort: { deviceId: sw.id, name: portName } } })
    } else if (cable.source === 'discovered') {
      const other = cable.aInterfaceId === end.id ? cable.bInterfaceId : cable.aInterfaceId
      if (swPort && other === swPort.id) continue
      out.push({ key: `fdb|switch|${f.mac}`, type: 'mismatch', source: 'switch', summary: label,
        apply: { action: 'update', entity: 'cable', id: cable.id, data: { lastSeenAt: new Date() }, ensurePort: { deviceId: sw.id, name: portName } } })
    } else {
      // a manual cable is never changed — an observed difference is only shown
      const other = cable.aInterfaceId === end.id ? cable.bInterfaceId : cable.aInterfaceId
      if (swPort && other === swPort.id) continue
      out.push({ key: `fdb|switch|${f.mac}`, type: 'mismatch', source: 'switch', summary: `${label} (manual cable differs)`,
        apply: { action: 'update', entity: 'cable', id: cable.id, data: {} } })
    }
  }
  return out
}

/** applies one proposal through the normal registry path (journaled as discovery:<source>) */
export async function applyProposal(p: Proposal): Promise<void> {
  const actor = `discovery:${p.source}`
  const a = p.apply
  if (a.entity === 'cable' && Object.keys(a.data).length === 0) throw new Error('a manual cable is changed by hand only')
  let portId: number | undefined
  if (a.ensurePort) {
    const existing = await prisma.interface.findUnique({ where: { deviceId_name: { deviceId: a.ensurePort.deviceId, name: a.ensurePort.name } } })
    portId = existing?.id ?? (await createRecord('interface', { deviceId: a.ensurePort.deviceId, name: a.ensurePort.name, kind: 'ethernet', ips: [] }, actor)).id
  }
  if (a.action === 'create') {
    await createRecord(a.entity, a.entity === 'cable' ? { ...a.data, bInterfaceId: portId } : a.data, actor)
  } else if (a.id) {
    if (a.entity === 'cable' && portId) {
      const c = await prisma.cable.findUnique({ where: { id: a.id } })
      const endIsA = c && (await prisma.interface.findUnique({ where: { id: c.aInterfaceId } }))?.deviceId !== a.ensurePort?.deviceId
      await updateRecord('cable', a.id, { ...a.data, ...(endIsA ? { bInterfaceId: portId } : { aInterfaceId: portId }) }, actor, { manual: false })
    } else {
      await updateRecord(a.entity, a.id, a.data, actor, { manual: false })
    }
  }
  await prisma.discovery.updateMany({ where: { key: p.key.split('|')[2] }, data: { state: 'applied' } })
}

export async function ignoreProposal(key: string): Promise<void> {
  const [kind, source, k] = key.split('|')
  await prisma.discovery.upsert({
    where: { source_kind_key: { source, kind, key: k } },
    create: { source, kind, key: k, data: {}, state: 'ignored' },
    update: { state: 'ignored' },
  })
}

/** the collector tick: keep the site view in step with the registry, then discover (only once the registry is used) */
export async function registryTick(): Promise<{ rack: number; devices: number; proposals: number; applied: number; mode: AutoFill } | { empty: true }> {
  const view = await refreshRegistrySite()
  if (await prisma.device.count() === 0) return { empty: true }
  const d = await runDiscovery({ apply: true })
  return { ...view, proposals: d.proposals.length, applied: d.applied, mode: d.mode }
}
