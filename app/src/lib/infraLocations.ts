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
import { TEMPLATES } from '@/lib/devices'

/** The bundled drawing of this model, by the template's own `match` (a regular expression for the model). */
function templateFor(model: string | undefined): string | null {
  if (!model) return null
  for (const [id, t] of Object.entries(TEMPLATES)) {
    if (!t.match) continue
    try { if (new RegExp(t.match, 'i').test(model)) return id } catch { /* a bad pattern matches nothing */ }
  }
  return null
}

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
}

export interface InfraRack { id: number; name: string; heightU: number }

export interface InfraLocation {
  key: string
  name: string
  kind: string
  racks: InfraRack[]
  machines: InfraMachine[]
}

const ROLE_OF_KIND: Record<ChassisKind, string> = { rack: 'server', tower: 'pc', desktop: 'pc', laptop: 'laptop', other: 'pc' }

const norm = (s: string) => s.trim().toLowerCase()

export async function infraLocations(visibleSite: (siteId: number | null) => boolean): Promise<InfraLocation[]> {
  const [locations, devices, agents, snapshots] = await Promise.all([
    prisma.location.findMany({ orderBy: { name: 'asc' }, select: { id: true, name: true, kind: true, siteId: true, racks: { orderBy: { name: 'asc' }, select: { id: true, name: true, heightU: true } } } }),
    prisma.device.findMany({
      where: { status: { not: 'decommissioned' } },
      select: { id: true, name: true, role: true, templateId: true, locationId: true, rackId: true, positionU: true, face: true, siteId: true, manufacturer: true, model: true },
    }),
    prisma.agent.findMany({ where: { revokedAt: null }, select: { id: true, hostname: true, name: true, site: true, siteRefId: true, deviceId: true, lastSeenAt: true } }),
    readSnapshots(),
  ])

  const out = new Map<string, InfraLocation>()
  for (const l of locations) {
    if (!visibleSite(l.siteId)) continue
    out.set(`loc:${l.id}`, { key: `loc:${l.id}`, name: l.name, kind: l.kind, racks: l.racks, machines: [] })
  }
  const byName = new Map([...out.values()].map((l) => [norm(l.name), l]))

  const reportingDevices = new Set(agents.map((a) => a.deviceId).filter((x): x is number => x !== null))
  // a device set into a rack but not to a place stands where its rack stands
  const rackPlace = new Map(locations.flatMap((l) => l.racks.map((r) => [r.id, l.id] as const)))
  for (const d of devices) {
    const placeId = d.locationId ?? (d.rackId !== null ? rackPlace.get(d.rackId) ?? null : null)
    if (!visibleSite(d.siteId) || placeId === null) continue
    const loc = out.get(`loc:${placeId}`)
    if (!loc) continue
    loc.machines.push({
      key: `dev:${d.id}`, name: d.name, role: d.role, templateId: d.templateId,
      rackId: d.rackId, positionU: d.rackId !== null ? d.positionU : null, face: d.face,
      href: `/inventory/${d.id}`, sub: [d.manufacturer, d.model].filter(Boolean).join(' '),
      reporting: reportingDevices.has(d.id),
    })
  }

  const snapByHost = new Map(snapshots.map((s) => [s.host.hostname, s]))
  for (const a of agents) {
    if (a.deviceId !== null || !visibleSite(a.siteRefId)) continue   // already drawn as its registry device
    const where = a.site?.trim() || ''
    const key = where ? norm(where) : ''
    let loc = key ? byName.get(key) : undefined
    if (!loc) {
      const k = `agent:${key}`
      loc = out.get(k)
      if (!loc) {
        loc = { key: k, name: where, kind: 'city', racks: [], machines: [] }
        out.set(k, loc)
        if (key) byName.set(key, loc)
      }
    }
    const sys = snapByHost.get(a.hostname)?.system
    const templateId = templateFor(sys?.model)
    // a known rack model is a rack server even when the agent is too old to say so
    const kind: ChassisKind = sys?.kind ?? (templateId ? 'rack' : 'other')
    loc.machines.push({
      key: `agent:${a.id}`, name: a.name?.trim() || a.hostname, role: ROLE_OF_KIND[kind], templateId,
      rackId: null, positionU: null, face: null,
      href: `/servers/${a.id}`, sub: [sys?.vendor, sys?.model].filter(Boolean).join(' '),
      reporting: Boolean(a.lastSeenAt && Date.now() - a.lastSeenAt.getTime() < 2 * 3600_000),
    })
  }

  // places with something in them first, then by name; an empty registry location still shows, it is real
  return [...out.values()].sort((x, y) =>
    Number(y.machines.length > 0 || y.racks.length > 0) - Number(x.machines.length > 0 || x.racks.length > 0)
    || x.name.localeCompare(y.name))
}
