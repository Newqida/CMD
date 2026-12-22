// Discovery for the equipment registry (docs/INVENTORY-PLAN.md, phase I3): what CMD sees on its own, compared
// with what is recorded.
//   disks   — enclosure bays and server backplanes (hardware collector), the Proxmox host disk list; by serial
//   cables  — the switch FDB: a port that learned exactly one MAC, and that MAC is an interface in the registry
// Every observation is kept in `discoveries` (first/last seen). Proposals are computed from them:
//   new       — seen, not recorded (a disk → a component of the device in that bay)
//   mismatch  — recorded elsewhere (another bay or device, or the cable goes to another switch port)
//   ports     — of a device that cannot be asked, by its model (lib/registry/autoParts.ts); of a switch, by what it reports
//   parts     — processors, memory, power supplies and cards, as the machine or its management controller tells them
//   missing   — a recorded disk of a monitored device not seen for MISSING_DAYS → status "removed"
// What is found is applied at once, with a journal line (actor "discovery:<source>") that can be rolled back: which disk
// stands in which bay is a fact, not a question. New DEVICES are not here: Inventory announces them and asks where they
// stand (components/registry/FoundServers.tsx). Never: deleting anything, changing a field a person edited
// (manualFields), touching a manual cable.
import { prisma } from '@/lib/prisma'
import { forgetOldTasks } from '@/lib/sourceTasks'
import { boundDeviceSlugs } from '@/lib/agentIdentity'
import { get } from '@/lib/collect/store'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import { listPhysicalDisks, hasCredentials } from '@/lib/proxmox'
import { serverTargets } from '@/lib/servers'
import { createRecord, updateRecord } from './store'
import { normMac } from './fields'
import { refreshRegistrySite } from './siteView'
import { logger } from '@/lib/logger'
import { physicalNic } from '@/lib/rackDrawing'
import { readSnapshots, VIRTUAL_DISK } from './snapshot'
import type { ReportedDevice } from './deviceReport'
import { readSource } from '@/lib/sourceStore'
import { baysOfTemplate, deviceOfShelf, ownDisks, shelvesOf } from '@/lib/shelves'
import { facePorts } from '@/lib/sourceReadings'
import { loadInventory } from '@/lib/inventory'
import { TEMPLATES } from '@/lib/devices'
import { partChanges, partsOf, placeholderFor, portsToAdd, type PartSeen } from './autoParts'

const MISSING_DAYS = 3

interface Proposal {
  key: string                    // stable id: kind|source|object key
  type: 'new' | 'mismatch' | 'missing'
  source: string
  summary: string
  apply: { action: 'create' | 'update'; entity: 'component' | 'cable' | 'interface'; id?: number; data: Record<string, unknown>; ensurePort?: { deviceId: number; name: string } }
}

interface DiskSeen { serial: string; model: string; wwn?: string; sizeBytes?: number; device: string; slot: string; source: string }
interface FdbSeen { mac: string; switchKey: string; port: number; ip: string }
interface NicSeen { mac: string; name: string; device: string; source: string }
interface MadeOf { parts: Map<string, PartSeen[]>; reporting: Set<string>; switchPorts: Map<string, { name: string; kind: 'ethernet' | 'sfp' }[]> }
const NOTHING: MadeOf = { parts: new Map(), reporting: new Set(), switchPorts: new Map() }


/** A collected device is addressed by what identifies it: its serial when it has one, its address otherwise. */
export function deviceSlug(dev: ReportedDevice): string {
  const base = dev.serial || dev.name || dev.address
  return `${dev.kind}-${base}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60)
}

/** what the collectors currently see */
async function observe(): Promise<{ disks: DiskSeen[]; fdb: FdbSeen[]; nics: NicSeen[]; made: MadeOf }> {
  const made: MadeOf = { parts: new Map(), reporting: new Set(), switchPorts: new Map() }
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
    const face = facePorts(s.switch.ports)
    made.switchPorts.set(switchKey, face.map((p, i) => ({ name: `port${i + 1}`, kind: p.medium === 'sfp' ? 'sfp' : 'ethernet' })))
    face.forEach((p, i) => {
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
    made.reporting.add(device)
    const parts = partsOf(s)
    if (parts.length) made.parts.set(device, parts)
    for (const i of s.interfaces) if (physicalNic(i.name) || /^(wl|ww)/.test(i.name)) nics.push({ mac: i.mac, name: i.name, device, source: 'snapshot' })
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
  return { disks, fdb, nics, made }
}

// One round at a time: a new device asks for a round of its own, and two rounds side by side would both find the same
// disk unrecorded and write it twice. Kept on globalThis — the pages and the background collectors load this file apart.
const G = globalThis as unknown as { __cmdDiscovery?: Promise<unknown> }

/** records what is seen, compares it with the registry and brings the registry in step */
export function runDiscovery(): Promise<{ applied: number; failed: number }> {
  const next = (G.__cmdDiscovery ?? Promise.resolve()).catch(() => {}).then(round)
  G.__cmdDiscovery = next
  return next
}

async function round(): Promise<{ applied: number; failed: number }> {
  const { disks, fdb, nics, made } = await observe()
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

  let applied = 0, failed = 0
  for (const p of await propose(disks, fdb, nics, made)) {
    try { await applyProposal(p); applied++ } catch (e) { failed++; logger.debug({ err: (e as Error).message, what: p.summary }, 'registry discovery: not applied') }
  }
  return { applied, failed }
}

export async function propose(disks: DiskSeen[], fdb: FdbSeen[], nics: NicSeen[], made: MadeOf = NOTHING): Promise<Proposal[]> {
  const out: Proposal[] = []
  const [devices, allComps, ifaces, cables, ignored, gone, agents] = await Promise.all([
    prisma.device.findMany({ select: { id: true, slug: true, name: true, serial: true, monitored: true, role: true, model: true, templateId: true } }),
    prisma.component.findMany(),
    prisma.interface.findMany({ select: { id: true, deviceId: true, name: true, mac: true, kind: true } }),
    prisma.cable.findMany(),
    prisma.discovery.findMany({ where: { state: 'ignored' }, select: { source: true, kind: true, key: true } }),
    prisma.changeLog.findMany({ where: { entityType: 'interface', action: 'delete' }, select: { before: true } }),
    prisma.agent.findMany({ where: { deviceId: { not: null }, revokedAt: null }, select: { deviceId: true } }),
  ])
  const comps = allComps.filter((c) => c.kind === 'disk')
  const skip = new Set(ignored.map((x) => `${x.kind}|${x.source}|${x.key}`))
  const bySlug = new Map(devices.map((d) => [d.slug, d]))
  const byId = new Map(devices.map((d) => [d.id, d]))

  for (const d of disks) {
    if (skip.has(`disk|${d.source}|${d.serial}`)) continue
    const dev = bySlug.get(d.device)
    if (!dev) continue      // the device itself is not in the registry yet
    const c = comps.find((x) => x.serial === d.serial && x.status !== 'removed')
    // a disk that was gone and is back; one a person marked as removed stays so
    const back = c ? undefined : comps.find((x) => x.serial === d.serial && x.status === 'removed')
    if (back) {
      if (back.manualFields.includes('status')) continue
      out.push({ key: `disk|${d.source}|${d.serial}`, type: 'mismatch', source: d.source, summary: `${dev.name} · ${d.slot}: ${d.serial}`,
        apply: { action: 'update', entity: 'component', id: back.id, data: { deviceId: dev.id, slot: d.slot, status: 'active' } } })
    } else if (!c) {
      out.push({ key: `disk|${d.source}|${d.serial}`, type: 'new', source: d.source, summary: `${dev.name} · ${d.slot}: ${d.model} ${d.serial}`,
        apply: { action: 'create', entity: 'component', data: { deviceId: dev.id, kind: 'disk', slot: d.slot, model: d.model || null, serial: d.serial, wwn: d.wwn ?? null, sizeBytes: d.sizeBytes ?? null, status: 'active' } } })
    } else if (c.deviceId !== dev.id || c.slot !== d.slot) {
      if (c.manualFields.includes('slot') && c.deviceId === dev.id) continue   // a person set this slot
      // the bay number is the better answer: a reader that only knows the disk's system name does not replace it
      if (c.deviceId === dev.id && /^bay /.test(c.slot ?? '') && !/^bay /.test(d.slot)) continue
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
    // the socket is recorded already, by the model: it takes the real name and the MAC, and keeps its cable
    const tpl = dev.templateId ? TEMPLATES[dev.templateId] : undefined
    const held = taken || !(tpl?.kind === 'server' || tpl?.kind === 'tower') ? null
      : placeholderFor(n.name, nics.filter((x) => x.device === n.device && physicalNic(x.name)).map((x) => x.name), ifaces.filter((i) => i.deviceId === dev.id), tpl.back.nics.prefix)
    if (held !== null) {
      out.push({ key: `interface|${n.source}|${n.mac}`, type: 'mismatch', source: n.source, summary: `${dev.name} · ${n.name}: ${n.mac}`, apply: { action: 'update', entity: 'interface', id: held, data: { name: n.name, mac: n.mac } } })
      continue
    }
    out.push({ key: `interface|${n.source}|${n.mac}`, type: taken ? 'mismatch' : 'new', source: n.source, summary: `${dev.name} · ${n.name}: ${n.mac}`,
      apply: taken
        ? { action: 'update', entity: 'interface', id: ifaces.find((i) => i.deviceId === dev.id && i.name === n.name)?.id, data: { mac: n.mac } }
        : { action: 'create', entity: 'interface', data: { deviceId: dev.id, name: n.name, kind: 'ethernet', mac: n.mac, ips: [] } } })
  }

  // ports nobody has to type in: a switch says how many it has, everything else has what its model has
  const dropped = new Map<number, Set<string>>()
  for (const g of gone) {
    const b = g.before as { deviceId?: number; name?: string } | null
    if (b?.deviceId && b.name) dropped.set(b.deviceId, (dropped.get(b.deviceId) ?? new Set()).add(b.name.toLowerCase()))
  }
  const withAgent = new Set(agents.map((a) => a.deviceId))
  for (const dev of devices) {
    const told = made.switchPorts.get(dev.slug), known = new Set(ifaces.filter((i) => i.deviceId === dev.id).map((i) => i.name.toLowerCase()))
    const add = told
      ? told.filter((p) => !known.has(p.name) && !dropped.get(dev.id)?.has(p.name)).map((p) => ({ deviceId: dev.id, ...p }))
      : portsToAdd(dev, ifaces, dropped.get(dev.id) ?? new Set(), made.reporting.has(dev.slug) || withAgent.has(dev.id))
    for (const p of add) out.push({ key: `port|${told ? 'switch' : 'template'}|${dev.slug}:${p.name}`, type: 'new', source: told ? 'switch' : 'template', summary: `${dev.name} · ${p.name}`,
      apply: { action: 'create', entity: 'interface', data: { deviceId: dev.id, name: p.name, kind: p.kind, ips: [] } } })
  }

  // the parts a machine names itself
  for (const [slug, parts] of made.parts) {
    const dev = bySlug.get(slug)
    if (!dev) continue
    for (const c of partChanges(dev.id, parts, allComps)) out.push({ key: `part|snapshot|${slug}:${c.summary}`, type: c.id ? 'mismatch' : 'new', source: 'snapshot', summary: `${dev.name} · ${c.summary}`,
      apply: { action: c.id ? 'update' : 'create', entity: 'component', id: c.id, data: c.data } })
  }

  // missing: recorded disks of monitored devices, not seen by any source for MISSING_DAYS
  const recent = await prisma.discovery.findMany({
    where: { kind: 'disk', lastSeenAt: { gt: new Date(Date.now() - MISSING_DAYS * 86_400_000) } }, select: { key: true, lastSeenAt: true, data: true },
  })
  const seenRecently = new Set(recent.map((x) => x.key))
  // a machine nobody reads right now tells nothing about its disks: "gone" is said only next to a disk that is seen
  const read = new Set(recent.filter((x) => x.lastSeenAt.getTime() > Date.now() - 86_400_000).map((x) => (x.data as { device?: string } | null)?.device))
  for (const c of comps) {
    const on = byId.get(c.deviceId)
    if (!c.serial || c.status === 'removed' || c.manualFields.includes('status') || !on?.monitored || !read.has(on.slug) || seenRecently.has(c.serial)) continue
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
    }
    // a manual cable is never changed
  }
  return out
}

/** applies one proposal through the normal registry path (journaled as discovery:<source>) */
async function applyProposal(p: Proposal): Promise<void> {
  const actor = `discovery:${p.source}`
  const a = p.apply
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

/** the collector tick: keep the site view in step with the registry, then discover (only once the registry is used) */
export async function registryTick(): Promise<{ rack: number; devices: number; applied: number; failed: number } | { empty: true }> {
  const view = await refreshRegistrySite()
  if (await prisma.device.count() === 0) return { empty: true }
  await forgetOldTasks()
  return { ...view, ...await runDiscovery() }
}
