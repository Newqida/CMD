// Applying per-site and per-device access to the registry.
//
// The rules themselves live in lib/access.ts; this is where they meet the registry's six kinds of record.
// Everything in the registry hangs off a device or a site in the end, so each kind is reduced to the device
// or site it belongs to and then asked the same two questions: may this person see it, may they change it.
//
// Lists are filtered after the query rather than inside it. A registry holds hundreds of rows, not millions,
// and a filter written once in one place is worth more here than a clever query written six times.

import { prisma } from '@/lib/prisma'
import { canSeeDevice, canSeeSite, canControlDevice, canControlSite, type Access } from '@/lib/access'
import type { Entity } from './fields'
import { listRecords } from './store'

type Row = Record<string, unknown>

const num = (v: unknown): number | null => (typeof v === 'number' ? v : null)

/** The site a location belongs to, and the device every other kind hangs off. */
interface Owner { siteId: number | null; device: { id: number; siteId: number | null } | null }

async function ownerOf(entity: Entity, row: Row): Promise<Owner> {
  switch (entity) {
    case 'location':
      return { siteId: num(row.siteId), device: null }
    case 'device':
      return { siteId: num(row.siteId), device: { id: num(row.id) ?? 0, siteId: num(row.siteId) } }
    case 'rack': {
      const id = num(row.locationId)
      const loc = id === null ? null : await prisma.location.findUnique({ where: { id }, select: { siteId: true } })
      return { siteId: loc?.siteId ?? null, device: null }
    }
    case 'interface':
    case 'component': {
      const id = num(row.deviceId)
      const d = id === null ? null : await prisma.device.findUnique({ where: { id }, select: { id: true, siteId: true } })
      return { siteId: d?.siteId ?? null, device: d }
    }
    case 'cable': {
      // a cable is seen by whoever may see the device at its A end: both ends of one cable are, in practice,
      // inside one site, and the A end is the one the registry treats as the owner
      const id = num(row.aInterfaceId)
      const iface = id === null ? null : await prisma.interface.findUnique({
        where: { id }, select: { device: { select: { id: true, siteId: true } } },
      })
      return { siteId: iface?.device?.siteId ?? null, device: iface?.device ?? null }
    }
  }
}

export async function maySee(access: Access, entity: Entity, row: Row): Promise<boolean> {
  if (access.unrestricted) return true
  const o = await ownerOf(entity, row)
  return o.device ? canSeeDevice(access, o.device) : canSeeSite(access, o.siteId)
}

export async function mayChange(access: Access, entity: Entity, row: Row): Promise<boolean> {
  if (access.unrestricted) return true
  const o = await ownerOf(entity, row)
  return o.device ? canControlDevice(access, o.device) : canControlSite(access, o.siteId)
}

/** May this person change the record that already exists? Looks it up, since a PATCH body carries only the
 *  fields being changed and not the device or site the record hangs off. */
export async function mayChangeExisting(access: Access, entity: Entity, id: number): Promise<boolean> {
  if (access.unrestricted) return true
  const rows = await listRecords(entity, { id })
  const row = (rows[0] ?? null) as Row | null
  // a record that is not there is left to the store to report as missing, not to access as refused
  return row === null ? true : mayChange(access, entity, row)
}

/** The rows of a list this person may see. */
export async function visibleRows(access: Access, entity: Entity, rows: unknown[]): Promise<unknown[]> {
  if (access.unrestricted) return rows
  const keep = await Promise.all(rows.map((r) => maySee(access, entity, r as Row)))
  return rows.filter((_, i) => keep[i])
}
