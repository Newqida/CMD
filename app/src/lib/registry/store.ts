// Equipment registry: create / update / delete with integrity checks and the journal (change_logs).
// Every change is written with who made it (user name or "discovery:<source>") and the record before/after,
// so automatic changes can be rolled back. Server-only.
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { Entity } from './fields'
import { refreshRegistrySite } from './siteView'
import { pathFrom } from './cablePath'
import { freeSlot, leftOf, mountable, narrow, takenBy, topOf, unitsOf, type Standing } from './rackSpace'
import { logger } from '@/lib/logger'

type Tx = Prisma.TransactionClient
type Row = Record<string, unknown> & { id: number }

// the Prisma delegate of each entity, with the same narrow surface
interface Delegate {
  findMany(a?: unknown): Promise<Row[]>
  findUnique(a: unknown): Promise<Row | null>
  create(a: unknown): Promise<Row>
  update(a: unknown): Promise<Row>
  delete(a: unknown): Promise<Row>
}
function table(tx: Tx, e: Entity): Delegate {
  const map = { location: tx.location, rack: tx.rack, device: tx.device, interface: tx.interface, component: tx.component, cable: tx.cable }
  return map[e] as unknown as Delegate
}

/** a mistake of the caller (400/404/409), as opposed to a server fault */
export class RegistryError extends Error {
  constructor(message: string, public status: 400 | 404 | 409) { super(message) }
}

// fields a person edited are not overwritten by discovery later
const TRACK_MANUAL: Partial<Record<Entity, string[]>> = {
  device: ['name', 'role', 'status', 'templateId', 'manufacturer', 'model', 'serial', 'assetTag', 'locationId', 'rackId', 'positionU', 'rackMm', 'face', 'notes', 'tags'],
  component: ['slot', 'manufacturer', 'model', 'serial', 'status', 'notes'],
}

// JSON-safe copy for the journal (BigInt sizes, dates)
const plain = (r: unknown) => JSON.parse(JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? Number(v) : v))) as Prisma.InputJsonValue

function describe(e: Entity, r: Row): string {
  return `${e} ${String(r.name ?? r.slug ?? r.serial ?? r.label ?? `#${r.id}`)}`
}

const PLACE = ['rackId', 'positionU', 'rackMm', 'face', 'templateId'] as const
const STANDING = { id: true, name: true, templateId: true, positionU: true, rackMm: true, face: true, rackId: true } as const

/** Two devices never stand in one place: a unit already taken is refused, and a box narrower than the rack that names
 *  no place on its shelf gets the first free one. Only asked when the place itself changes. */
async function checkPlace(tx: Tx, data: Record<string, unknown>, before: Row | null): Promise<void> {
  if (before && !PLACE.some((k) => data[k] !== undefined && (data[k] ?? null) !== (before[k] ?? null))) return
  const now = { id: before?.id ?? 0, name: '', templateId: null, positionU: null, rackMm: null, face: null, rackId: null,
    ...Object.fromEntries(PLACE.flatMap((k) => { const v = data[k] !== undefined ? data[k] : before?.[k]; return v === undefined ? [] : [[k, v]] })) } as Standing
  if (now.rackId === null || now.positionU === null) { if (data.positionU !== undefined || !before) data.rackMm = null; return }
  if (!mountable(now.templateId)) throw new RegistryError('a tower stands beside the rack, not in it: leave the position empty', 400)
  const rack = await tx.rack.findUnique({ where: { id: now.rackId }, select: { heightU: true } })
  if (!rack) return
  if (topOf(now) > rack.heightU) throw new RegistryError(`it takes U${now.positionU}–${topOf(now)}, the rack ends at U${rack.heightU}`, 400)
  const others: Standing[] = await tx.device.findMany({ where: { rackId: now.rackId, positionU: { not: null }, ...(before ? { id: { not: before.id } } : {}) }, select: STANDING })
  const box = narrow(now)
  // a place on the shelf somebody named is kept to; one nobody named is found
  const left = box && data.rackMm == null ? freeSlot(others, now, now.positionU, rack.heightU) : takenBy(others, now, now.positionU) ? null : leftOf(now)
  if (left === null) {
    const who = takenBy(others, now, now.positionU)
    throw new RegistryError(`U${now.positionU} is already taken by ${who?.name ?? 'another device'}`, 409)
  }
  data.rackMm = box ? left : null
}

async function check(tx: Tx, e: Entity, data: Record<string, unknown>, id: number | null, before: Row | null = null): Promise<void> {
  if (e === 'location' && id !== null && data.parentId !== undefined && data.parentId !== null) {
    // the new parent must not be this location or one of its descendants
    let p: number | null = data.parentId as number
    for (let depth = 0; p !== null && depth < 64; depth++) {
      if (p === id) throw new RegistryError('a location cannot be inside itself', 400)
      p = ((await tx.location.findUnique({ where: { id: p }, select: { parentId: true } }))?.parentId) ?? null
    }
  }
  if (e === 'device') {
    if (data.positionU != null && data.rackId === null) throw new RegistryError('positionU needs a rack', 400)
    if (data.rackId) {
      const rack = await tx.rack.findUnique({ where: { id: data.rackId as number } })
      if (!rack) throw new RegistryError('rack not found', 400)
      if (data.positionU != null && (data.positionU as number) > rack.heightU) throw new RegistryError(`positionU is above the rack height (${rack.heightU}U)`, 400)
      // a device in a rack stands in the rack's location
      data.locationId = rack.locationId
    } else if (data.rackId === undefined && before?.rackId && data.locationId !== undefined && data.locationId !== before.locationId) {
      // moved to another place: the rack it stood in stayed behind
      data.rackId = null; data.positionU = null
    }
    await checkPlace(tx, data, before)
  }
  if (e === 'rack' && before && typeof data.heightU === 'number' && data.heightU < (before.heightU as number)) {
    const over = (await tx.device.findMany({ where: { rackId: before.id, positionU: { not: null } }, select: STANDING })).find((d) => (d.positionU as number) + unitsOf(d) - 1 > (data.heightU as number))
    if (over) throw new RegistryError(`${over.name} stands above U${data.heightU}: move it first`, 409)
  }
  if (e === 'component' && data.serial) {
    const dup = await tx.component.findFirst({ where: { serial: data.serial as string, status: { not: 'removed' }, ...(id ? { id: { not: id } } : {}) } })
    if (dup) throw new RegistryError(`serial ${data.serial as string} is already recorded (component #${dup.id})`, 409)
  }
  if (e === 'cable') {
    const a = data.aInterfaceId as number | undefined, b = data.bInterfaceId as number | undefined
    if (a !== undefined && a === b) throw new RegistryError('a cable connects two different interfaces', 400)
    for (const end of [a, b]) {
      if (end === undefined) continue
      const busy = await tx.cable.findFirst({ where: { OR: [{ aInterfaceId: end }, { bInterfaceId: end }], ...(id ? { id: { not: id } } : {}) } })
      if (busy) throw new RegistryError(`interface #${end} already has a cable (#${busy.id})`, 409)
    }
  }
}

// Prisma takes DbNull, not null, for an empty JSON column
const JSON_FIELDS = ['metrics', 'layout']
function dbData(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data }
  for (const k of JSON_FIELDS) if (k in out && out[k] === null) out[k] = Prisma.DbNull
  return out
}

function prismaError(err: unknown): never {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') throw new RegistryError(`already exists: ${String((err.meta?.target as string[] | undefined)?.join(', ') ?? 'unique field')}`, 409)
    if (err.code === 'P2003') throw new RegistryError('a referenced record does not exist, or the record is still in use', 400)
    if (err.code === 'P2025') throw new RegistryError('not found', 404)
  }
  throw err
}

// the rack diagram and port labels follow the registry right after a change, not only on the next collector run
function afterWrite(): void {
  refreshRegistrySite().catch((e: Error) => logger.warn({ err: e.message }, 'registry site view refresh failed'))
}

/** what a person filled in when making the record is theirs from the start: a template picked in the form
 *  is a decision, and the question that offered the versions of that model must not come back */
export function manualOnCreate(e: Entity, data: Record<string, unknown>): string[] {
  const track = TRACK_MANUAL[e] ?? []
  return track.filter((k) => data[k] !== undefined && data[k] !== null && data[k] !== '')
}

export async function createRecord(e: Entity, data: Record<string, unknown>, actor: string, opts: { manual: boolean } = { manual: false }): Promise<Row> {
  try {
    return await prisma.$transaction(async (tx) => {
      await check(tx, e, data, null)
      if (opts.manual && TRACK_MANUAL[e]) data = { ...data, manualFields: manualOnCreate(e, data) }
      // a device or a location with no site of its own belongs to the site CMD was installed for: nothing in
      // the registry is allowed to end up outside every site, or access by site could not cover it
      const withSite = { ...data }
      if ((e === 'device' || e === 'location') && withSite.siteId == null) {
        const def = await tx.site.findFirst({ where: { isDefault: true }, select: { id: true } })
        if (def) withSite.siteId = def.id
      }
      const row = await table(tx, e).create({ data: dbData(withSite) })
      await tx.changeLog.create({ data: { action: 'create', entityType: e, entityId: row.id, description: describe(e, row), actor, after: plain(row) } })
      return row
    }).finally(afterWrite)
  } catch (err) { if (err instanceof RegistryError) throw err; prismaError(err) }
}

export async function updateRecord(e: Entity, id: number, data: Record<string, unknown>, actor: string, opts: { manual: boolean } = { manual: true }): Promise<Row> {
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await table(tx, e).findUnique({ where: { id } })
      if (!before) throw new RegistryError('not found', 404)
      // device: a rack change re-derives the location; keep the stored rack when only positionU changes
      if (e === 'device' && data.positionU != null && data.rackId === undefined) data.rackId = before.rackId
      await check(tx, e, data, id, before)
      const track = opts.manual ? TRACK_MANUAL[e] : undefined
      if (track) {
        const edited = Object.keys(data).filter((k) => track.includes(k))
        data.manualFields = Array.from(new Set([...((before.manualFields as string[] | undefined) ?? []), ...edited]))
      }
      const row = await table(tx, e).update({ where: { id }, data: dbData(data) })
      // what stands in a rack moves with it
      if (e === 'rack' && row.locationId !== before.locationId) await tx.device.updateMany({ where: { rackId: id }, data: { locationId: row.locationId as number } })
      await tx.changeLog.create({ data: { action: 'update', entityType: e, entityId: id, description: describe(e, row), actor, before: plain(before), after: plain(row) } })
      return row
    }).finally(afterWrite)
  } catch (err) { if (err instanceof RegistryError) throw err; prismaError(err) }
}

export async function deleteRecord(e: Entity, id: number, actor: string): Promise<void> {
  try {
    await prisma.$transaction(async (tx) => {
      const before = await table(tx, e).findUnique({ where: { id } })
      if (!before) throw new RegistryError('not found', 404)
      await table(tx, e).delete({ where: { id } })
      await tx.changeLog.create({ data: { action: 'delete', entityType: e, entityId: id, description: describe(e, before), actor, before: plain(before) } })
    }).finally(afterWrite)
  } catch (err) { if (err instanceof RegistryError) throw err; prismaError(err) }
}

// what each list returns alongside the rows
const INCLUDE: Partial<Record<Entity, object>> = {
  rack: { _count: { select: { devices: true } } },
  device: { _count: { select: { interfaces: true, components: true } } },
  interface: { cablesA: { select: { id: true, bInterfaceId: true } }, cablesB: { select: { id: true, aInterfaceId: true } } },
}
const ORDER: Record<Entity, object> = {
  location: { name: 'asc' }, rack: { name: 'asc' }, device: { name: 'asc' },
  interface: { name: 'asc' }, component: [{ kind: 'asc' }, { slot: 'asc' }], cable: { id: 'asc' },
}

export async function listRecords(e: Entity, where: Record<string, unknown> = {}): Promise<unknown[]> {
  const rows = await table(prisma, e).findMany({ where, orderBy: ORDER[e], ...(INCLUDE[e] ? { include: INCLUDE[e] } : {}), take: 5000 })
  return plain(rows) as unknown[]
}

/** a device with everything its card shows: place, interfaces with the far end of each cable, components, journal */
export async function deviceCard(id: number) {
  const d = await prisma.device.findUnique({
    where: { id },
    include: {
      location: true, rack: true, components: { orderBy: [{ kind: 'asc' }, { slot: 'asc' }] },
      interfaces: {
        orderBy: { name: 'asc' },
        include: {
          cablesA: { include: { b: { include: { device: { select: { id: true, name: true, slug: true } } } } } },
          cablesB: { include: { a: { include: { device: { select: { id: true, name: true, slug: true } } } } } },
        },
      },
    },
  })
  if (!d) return null
  // a cable into a patch panel goes on through it: what is really at the other end of every port here
  const panel = await prisma.interface.findMany({ where: { OR: [{ deviceId: id }, { device: { role: 'patch' } }] }, select: { id: true } })
  const cables = await prisma.cable.findMany({ where: { OR: [{ aInterfaceId: { in: panel.map((x) => x.id) } }, { bInterfaceId: { in: panel.map((x) => x.id) } }] }, select: { aInterfaceId: true, bInterfaceId: true } })
  const ports = await prisma.interface.findMany({
    where: { id: { in: [...new Set([...panel.map((x) => x.id), ...cables.flatMap((c) => [c.aInterfaceId, c.bInterfaceId])])] } },
    select: { id: true, name: true, device: { select: { id: true, name: true, role: true } } },
  })
  // port2 before port10
  const interfaces = d.interfaces.map((i) => ({ ...i, path: pathFrom(i.id, ports, cables) })).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
  const journal = await prisma.changeLog.findMany({
    where: { OR: [{ entityType: 'device', entityId: id }, { entityType: { in: ['interface', 'component'] }, after: { path: ['deviceId'], equals: id } }] },
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, action: true, entityType: true, description: true, actor: true, createdAt: true },
  })
  return plain({ ...d, interfaces, journal })
}

export async function journalPage(limit = 100) {
  return plain(await prisma.changeLog.findMany({
    where: { entityType: { in: ['location', 'rack', 'device', 'interface', 'component', 'cable'] } },
    orderBy: { createdAt: 'desc' }, take: Math.min(limit, 500),
    select: { id: true, action: true, entityType: true, entityId: true, description: true, actor: true, createdAt: true },
  }))
}

// fields of a record that a rollback writes back (not the id or the timestamps, not the counters of a list)
const SKIP_ON_RESTORE = new Set(['id', 'createdAt', 'updatedAt', '_count'])
const restorable = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).filter(([k]) => !SKIP_ON_RESTORE.has(k))
  // places on a shelf were counted in quarters of it before 1.9
  .map(([k, v]) => (k === 'rackSlot' ? ['rackMm', typeof v === 'number' ? v * 110 : null] : k === 'manualFields' && Array.isArray(v) ? [k, v.map((x: unknown) => (x === 'rackSlot' ? 'rackMm' : x))] : [k, v])))

/**
 * Undoes one journal entry: a create is deleted, an update gets its `before` values back, a delete is recreated
 * (with the same id). The rollback itself is journaled. Fails when the record changed again since — roll back the
 * later change first.
 */
export async function rollback(logId: number, actor: string): Promise<void> {
  const log = await prisma.changeLog.findUnique({ where: { id: logId } })
  if (!log || log.entityId === null) throw new RegistryError('not found', 404)
  const e = log.entityType as Entity
  if (!['location', 'rack', 'device', 'interface', 'component', 'cable'].includes(e)) throw new RegistryError('not a registry change', 400)
  const later = await prisma.changeLog.findFirst({ where: { entityType: e, entityId: log.entityId, id: { gt: log.id }, action: { not: 'rollback' } } })
  if (later) throw new RegistryError(`changed again later (journal #${later.id}) — roll that back first`, 409)
  const before = log.before as Record<string, unknown> | null
  try {
    await prisma.$transaction(async (tx) => {
      const t = table(tx, e)
      if (log.action === 'create') await t.delete({ where: { id: log.entityId } })
      else if (log.action === 'update' && before) await t.update({ where: { id: log.entityId }, data: dbData(restorable(before)) })
      else if (log.action === 'delete' && before) await t.create({ data: dbData({ id: log.entityId, ...restorable(before) }) })
      else throw new RegistryError('this change cannot be rolled back', 400)
      await tx.changeLog.create({ data: { action: 'rollback', entityType: e, entityId: log.entityId, description: `rollback of #${log.id}: ${log.description}`, actor } })
    }).finally(afterWrite)
  } catch (err) { if (err instanceof RegistryError) throw err; prismaError(err) }
}
