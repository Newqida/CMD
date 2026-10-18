// First fill of an empty registry from what the site already describes (docs/INVENTORY-PLAN.md, phase I2):
//   site.json → devices[]  — devices with an interface per MAC (IP on the first)
//   site.json → rack[]     — the same devices placed in one rack, monitored, with template, metrics and layout;
//                            USB links between rack devices become USB cables
// Each record goes through the normal create path, so the journal shows "import:site.json".
// CT/VM entries (kind gateway) are not physical and stay in site.json.
import { prisma } from '@/lib/prisma'
import { loadInventory, type DeviceKind } from '@/lib/inventory'
import { TEMPLATES } from '@/lib/devices'
import { createRecord, updateRecord, deleteRecord, RegistryError } from './store'
import type { Entity } from './fields'
import { refreshRegistrySite } from './siteView'

const ACTOR = 'import:site.json'
const ROLE: Partial<Record<DeviceKind, string>> = { router: 'router', ap: 'ap', switch: 'switch', server: 'server', pc: 'pc', bmc: 'other', other: 'other' }
const TPL_ROLE: Record<string, string> = { server: 'server', switch: 'switch', shelf: 'storage' }
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64) || 'item'

/** all or nothing: when a step fails, what this run created is deleted again (newest first) */
export async function importSite(): Promise<{ created: number }> {
  if (await prisma.device.count() > 0) throw new RegistryError('the registry already has devices — import only fills an empty one', 409)
  const made: { e: Entity; id: number }[] = []
  try {
    return await fill(made)
  } catch (err) {
    for (const m of made.reverse()) await deleteRecord(m.e, m.id, ACTOR).catch(() => { /* cascaded with its parent */ })
    await refreshRegistrySite()
    throw err
  }
}

async function fill(made: { e: Entity; id: number }[]): Promise<{ created: number }> {
  const inv = loadInventory()
  let created = 0
  const make = async (e: Entity, data: Record<string, unknown>) => { const row = await createRecord(e, data, ACTOR); made.push({ e, id: row.id }); created++; return row }

  const site = await make('location', { name: inv.host.name || 'Site', slug: slugOf(inv.host.name || 'site'), kind: 'room' })
  const rack = inv.rack.length ? await make('rack', { name: 'Rack 1', locationId: site.id, heightU: 42 }) : null

  // devices[] first: names, MACs, IPs. A BMC is a port of its server when the rack has exactly one server.
  const servers = inv.rack.filter((r) => TEMPLATES[r.template]?.kind === 'server')
  const bmcOwner = servers.length === 1 ? servers[0].device : null
  // ids compare case-insensitively ("Switch" in devices[] and "switch" in rack[] are one device)
  const deviceIds = new Map<string, number>()
  const key = (id: string) => id.toLowerCase()
  const kindOf = new Map<string, DeviceKind>()
  const ifaces: { slug: string; name: string; kind: string; mac?: string; ip?: string }[] = []
  for (const d of inv.devices) {
    if (d.kind === 'gateway') continue
    if (d.kind === 'bmc' && bmcOwner) {
      ifaces.push({ slug: key(bmcOwner), name: 'bmc', kind: 'bmc', mac: d.macs?.[0], ip: d.ip })
      continue
    }
    const row = await make('device', { name: d.name, slug: slugOf(d.id), role: ROLE[d.kind] ?? 'other', status: 'active', locationId: site.id, monitored: false, tags: [], face: null })
    deviceIds.set(key(d.id), row.id)
    kindOf.set(key(d.id), d.kind)
    ;(d.macs ?? [undefined]).forEach((mac, i) => ifaces.push({ slug: key(d.id), name: i === 0 ? 'eth0' : `eth${i}`, kind: 'ethernet', mac, ip: i === 0 ? d.ip : undefined }))
  }

  // rack[]: place and describe (a rack entry may refer to a device of devices[] or stand alone)
  let u = 1
  const usb: { from: string; port: number; to: string; module?: string }[] = []
  for (const r of [...inv.rack].reverse()) {
    const tpl = TEMPLATES[r.template]
    const layout: Record<string, unknown> = {}
    for (const k of ['cards', 'usbLinks', 'raid', 'pool', 'fanControl', 'attachedTo'] as const) if (r[k] !== undefined) layout[k] = r[k]
    const data = {
      name: r.title ?? `${tpl?.vendor ?? ''} ${tpl?.model ?? r.template}`.trim(), templateId: r.template, manufacturer: tpl?.vendor ?? null, model: tpl?.model ?? null,
      role: TPL_ROLE[tpl?.kind ?? ''] ?? 'other', rackId: rack?.id ?? null, positionU: rack ? u : null, face: 'front', monitored: true,
      metrics: r.metrics ?? null, layout: Object.keys(layout).length ? layout : null,
    }
    u += tpl?.units ?? 1
    // a rack entry whose id is not in devices[] (renamed there): the one unplaced devices[] entry of the same kind
    let existing = deviceIds.get(key(r.device))
    let renamed = false
    if (!existing) {
      const kind = tpl?.kind === 'server' ? 'server' : tpl?.kind === 'switch' ? 'switch' : null
      const free = kind ? Array.from(kindOf.entries()).filter(([k, v]) => v === kind && !inv.rack.some((x) => key(x.device) === k)) : []
      if (free.length === 1) {
        existing = deviceIds.get(free[0][0])
        deviceIds.set(key(r.device), existing as number)
        kindOf.delete(free[0][0])
        for (const i of ifaces) if (i.slug === free[0][0]) i.slug = key(r.device)
        renamed = true
      }
    }
    if (existing) {
      // the rack id is what the collectors and the link memory key on — keep it as the slug
      await updateRecord('device', existing, renamed ? { ...data, slug: slugOf(r.device) } : data, ACTOR, { manual: false })
    } else {
      const row = await make('device', { ...data, slug: slugOf(r.device), status: 'active', tags: [] })
      deviceIds.set(key(r.device), row.id)
    }
    for (const l of r.usbLinks ?? []) usb.push({ from: key(r.device), port: l.port, to: key(l.to), module: l.module })
  }

  const ifaceId = new Map<string, number>()
  for (const i of ifaces) {
    const deviceId = deviceIds.get(i.slug)
    if (!deviceId) continue
    const row = await make('interface', { deviceId, name: i.name, kind: i.kind, mac: i.mac ?? null, ips: i.ip ? [i.ip] : [] })
    ifaceId.set(`${i.slug}/${i.name}`, row.id)
  }
  for (const l of usb) {
    const a = deviceIds.get(l.from), b = deviceIds.get(l.to)
    if (!a || !b) continue
    const ia = await make('interface', { deviceId: a, name: `usb${l.port}`, kind: 'usb', ips: [] })
    const ib = await make('interface', { deviceId: b, name: `usb-b${l.module ? `-${l.module.toLowerCase()}` : ''}`, kind: 'usb', ips: [] })
    await make('cable', { aInterfaceId: ia.id, bInterfaceId: ib.id, kind: 'usb', status: 'connected' })
  }

  await refreshRegistrySite()
  return { created }
}
