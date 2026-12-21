// Which disks are IN a server and which stand in a shelf on a cable beside it, and in which bay of either. The
// operating system lists them all alike; only the boxes themselves tell (agent/enclosure_linux.go). A disk nobody
// placed stays with the server, as before. Pure, so it is tested on its own.

import { TEMPLATES } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'
import { matchTemplate } from '@/lib/registry/matchTemplate'
import type { HostSnapshot } from '@/lib/registry/snapshot'

type Enclosure = NonNullable<HostSnapshot['enclosures']>[number]
export type PlacedDisk = HostSnapshot['disks'][number] & {
  /** the bay, counted from zero in the order the box numbers them */
  at?: number
  /** a disk is there, and a RAID controller keeps it to itself: nothing but its presence is known */
  hidden?: boolean
}
export interface Shelf { id: string; slug: string; vendor: string; model: string; templateId: string; disks: PlacedDisk[] }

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
    return [{ id: e.id, slug: shelfSlug(e.id), vendor: e.vendor, model: e.model, templateId, disks }]
  })
}

/** The disks in the server itself. By serial, not by name: a shelf on two cables shows the same disk twice. */
export function ownDisks(s: Pick<HostSnapshot, 'disks' | 'enclosures'>): PlacedDisk[] {
  const away = new Set(shelvesOf(s).flatMap((x) => x.disks.map((d) => d.serial)).filter(Boolean))
  // a server with two backplanes counts the bays of each from zero; the larger one is the front the drawing shows
  const own = (s.enclosures ?? []).filter((e) => !(e.id && shelfTemplate(e))).sort((a, b) => b.bays.length - a.bays.length)[0]
  const disks: PlacedDisk[] = s.disks.filter((d) => !away.has(d.serial)).map((d) => {
    const bay = own?.bays.find((b) => b.disk === d.name)
    return bay ? { ...d, at: bay.at } : d
  })
  for (const b of own?.bays ?? []) {
    if (b.present && !b.disk) disks.push({ name: '', model: '', serial: '', wwn: '', sizeBytes: 0, at: b.at, hidden: true })
  }
  return disks
}

/** The number of the first bay on a drawing, and how many it has. */
export function baysOfTemplate(templateId: string | null | undefined): { first: number; count: number } {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const bays = (tpl ? faceLayout(tpl)?.front ?? [] : []).filter((e) => e.type === 'bays')
  return { first: bays.length ? Math.min(...bays.map((e) => e.first ?? 0)) : 0, count: bays.reduce((n, e) => n + (e.count ?? 0), 0) }
}

/** Where each disk stands, by serial, as a person would say it: "D3710 · 7" on a shelf, "2" in the server. */
export function diskPlaces(s: HostSnapshot, templateId: string | null): Map<string, string> {
  const out = new Map<string, string>()
  const put = (disks: PlacedDisk[], first: number, box: string) => {
    for (const d of disks) if (d.serial && d.at !== undefined) out.set(d.serial, [box, String(first + d.at)].filter(Boolean).join(' · '))
  }
  put(ownDisks(s), baysOfTemplate(templateId).first, '')
  for (const x of shelvesOf(s)) put(x.disks, baysOfTemplate(x.templateId).first, x.model)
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
