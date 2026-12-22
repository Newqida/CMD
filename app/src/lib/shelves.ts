// Which disks are IN a server and which stand in a shelf on a cable beside it, and in which bay of either. The
// operating system lists them all alike; only the boxes themselves tell (agent/enclosure_linux.go). A disk nobody
// placed stays with the server, as before. Pure, so it is tested on its own.

import { TEMPLATES } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'
import { matchTemplate } from '@/lib/registry/matchTemplate'
import { sameSerial } from '@/lib/diskReadings'
import type { HostSnapshot } from '@/lib/registry/snapshot'
import type { SmartDisk } from '@/lib/collect/collectors/monitoring'

type Enclosure = NonNullable<HostSnapshot['enclosures']>[number]
export type PlacedDisk = HostSnapshot['disks'][number] & {
  /** the bay, counted from zero in the order the box numbers them */
  at?: number
  /** a disk is there, and a RAID controller keeps it to itself: nothing but its presence is known */
  hidden?: boolean
}
export interface Shelf { id: string; slug: string; vendor: string; model: string; templateId: string; disks: PlacedDisk[]; paths: { bus: string; port: number }[] }

// what makers call a box of disks without a server in it. A server's own backplane says "BACKPLANE", "BP13G+",
// "SC826-P" or the name of an expander chip, and is not on this list
const SHELF = /\bD[23][67]\d0\b|\bD6020\b|\bMSA\d*|StorageWorks|PowerVault|\bMD\d{4}|\bDS\d{4}|\bDE\d{3,4}|\bEXP\d+|JBOD|\bDAE\b/i

function shelfTemplate(e: Enclosure): string | null {
  const t = matchTemplate(e.vendor, e.model)
  if (t?.template.kind === 'shelf') return t.id
  return SHELF.test(`${e.vendor} ${e.model}`) ? 'generic-shelf-24' : null
}

export const shelfSlug = (id: string) => `shelf-${id}`

/** The disk shelves this server sees, each with its disks by bay. */
export function shelvesOf(s: Pick<HostSnapshot, 'disks' | 'enclosures'>): Shelf[] {
  return (s.enclosures ?? []).flatMap((e) => {
    const templateId = e.id ? shelfTemplate(e) : null
    if (!templateId) return []
    const disks = e.bays.flatMap((b) => {
      const d = b.disk ? s.disks.find((x) => x.name === b.disk) : undefined
      return d ? [{ ...d, at: b.at }] : b.present ? [{ name: '', model: '', serial: '', wwn: '', sizeBytes: 0, at: b.at, hidden: true }] : []
    })
    return [{ id: e.id, slug: shelfSlug(e.id), vendor: e.vendor, model: e.model, templateId, disks, paths: e.paths ?? [] }]
  })
}

/** The disks in the server itself. By serial, not by name: a shelf on two cables shows the same disk twice. */
export function ownDisks(s: Pick<HostSnapshot, 'disks' | 'enclosures' | 'system'>): PlacedDisk[] {
  const away = new Set(shelvesOf(s).flatMap((x) => x.disks.map((d) => d.serial)).filter(Boolean))
  // a server with two backplanes counts the bays of each from zero; the larger one is the front the drawing shows
  const own = (s.enclosures ?? []).filter((e) => !(e.id && shelfTemplate(e))).sort((a, b) => b.bays.length - a.bays.length)[0]
  const first = baysOfTemplate(s.system ? matchTemplate(s.system.vendor, s.system.model)?.id : null).first
  const disks: PlacedDisk[] = s.disks.filter((d) => !away.has(d.serial)).map((d) => {
    const bay = own?.bays.find((b) => b.disk === d.name)
    if (bay) return { ...d, at: bay.at }
    // the RAID or the management controller says it by the number on the server
    return d.bay !== undefined && d.bay >= first ? { ...d, at: d.bay - first } : d
  })
  const told = new Set(disks.map((d) => d.at))
  for (const b of own?.bays ?? []) {
    if (b.present && !b.disk && !told.has(b.at)) disks.push({ name: '', model: '', serial: '', wwn: '', sizeBytes: 0, at: b.at, hidden: true })
  }
  return disks
}

/** The number of the first bay on a drawing, and how many it has. */
export function baysOfTemplate(templateId: string | null | undefined): { first: number; count: number } {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const bays = (tpl ? faceLayout(tpl)?.front ?? [] : []).filter((e) => e.type === 'bays')
  return { first: bays.length ? Math.min(...bays.map((e) => e.first ?? 0)) : 0, count: bays.reduce((n, e) => n + (e.count ?? 0), 0) }
}

/** What people call the server: "PowerEdge R610" is the R610. */
const shortModel = (model = '') => model.replace(/^(PowerEdge|ProLiant|ThinkSystem|System|PRIMERGY|SuperServer)\s+/i, '').trim()

/** The server's own name for its bays: only beside a shelf is there anything to tell apart. */
const ownBox = (s: HostSnapshot) => (shelvesOf(s).length ? shortModel(s.system?.model) || s.host.hostname : '')
const placeName = (box: string, bay: number) => [box, String(bay)].filter(Boolean).join(' · ')

/** Where each disk stands, by serial, as a person would say it: "D3710 · 7" on a shelf, "R610 · 2" in the server
 *  beside it, and plain "2" in a server on its own. */
export function diskPlaces(s: HostSnapshot, templateId: string | null): Map<string, string> {
  const out = new Map<string, string>()
  const put = (disks: PlacedDisk[], first: number, box: string) => {
    for (const d of disks) if (d.serial && d.at !== undefined) out.set(d.serial, placeName(box, first + d.at))
  }
  put(ownDisks(s), baysOfTemplate(templateId).first, ownBox(s))
  for (const x of shelvesOf(s)) put(x.disks, baysOfTemplate(x.templateId).first, x.model)
  return out
}

/**
 * The SMART table with the bay of every disk. A disk behind a RAID controller is no disk to the operating system: when
 * smartctl reaches it through the controller (megaraid,2) its number there is its bay; when nobody does, the box still
 * says which bay is taken, and the table says that much rather than keeping quiet about the disk.
 */
export function placeDisks(disks: SmartDisk[], s: HostSnapshot, templateId: string | null, raid?: { name: string; system: boolean }): SmartDisk[] {
  const places = diskPlaces(s, templateId)
  const first = baysOfTemplate(templateId).first
  const box = ownBox(s)
  const hidden = new Set(ownDisks(s).flatMap((d) => (d.hidden && d.at !== undefined ? [d.at] : [])))
  const out = disks.map((d): SmartDisk => {
    const place = places.get(d.serial) ?? [...places].find(([serial]) => sameSerial(serial, d.serial))?.[1]
    const behind = d.raid ? { role: d.role || (raid?.system ? 'system' : ''), raid: d.raid === 'RAID' && raid ? raid.name : d.raid } : {}
    if (place) return { ...d, ...behind, place }
    if (d.bay !== undefined) {
      hidden.delete(d.bay - first)
      return { ...d, ...behind, place: placeName(box, d.bay) }
    }
    const n = /megaraid\D*(\d+)/.exec(d.device)
    if (!n) return { ...d, ...behind }
    const known = hidden.delete(Number(n[1]))
    return { ...d, ...(raid ? { raid: raid.name } : {}), ...behind, ...(known ? { place: placeName(box, first + Number(n[1])) } : {}) }
  })
  for (const at of [...hidden].sort((a, b) => a - b)) {
    out.push({
      device: `bay ${first + at}`, host: disks[0]?.host ?? '', role: raid?.system ? 'system' : '', place: placeName(box, first + at), hidden: true, ...(raid ? { raid: raid.name } : {}),
      model: '', serial: '', smartOk: true, tempC: null, powerOnHours: null, wearLeftPct: null, loadCycles: null, loadCyclesRated: null, hddLifePct: null,
      reallocated: null, pending: null, uncorrectable: null, crc: null, capacityBytes: null, protocol: '', exitStatus: null,
    })
  }
  return out
}

interface ShelfDevice { slug: string; role: string; model: string | null; templateId: string | null }

/** The registry device this shelf is: recorded from here, or typed in by hand — then by its model, when there is only
 *  one of that model on both sides and so nothing to mix up. */
export function deviceOfShelf<T extends ShelfDevice>(shelf: Shelf, all: Shelf[], devices: T[]): T | undefined {
  const known = devices.find((d) => d.slug === shelf.slug)
  if (known || new Set(all.filter((x) => x.model === shelf.model).map((x) => x.id)).size > 1) return known
  const alike = devices.filter((d) => d.role === 'storage' && (d.templateId === shelf.templateId || (d.model ?? '').toLowerCase().includes(shelf.model.toLowerCase())))
  return alike.length === 1 && !/^shelf-[0-9a-f]{8,}$/.test(alike[0].slug) ? alike[0] : undefined
}
