// The rack section of the site editor while Inventory supplies the rack (siteView.ts): what is saved there belongs to
// the devices in Inventory. Written into site.json's overrides it would be kept and never read, and the form would
// jump back to the old values under the word "saved".
import type { RackEntry } from '@/lib/devices'

export interface RackRow { id: number; slug: string; name: string; templateId: string | null; layout: unknown; metrics: unknown }
export interface RackPatch { id: number; slug: string; data: Record<string, unknown> }

const LAYOUT = ['attachedTo', 'pool', 'raid', 'fanControl', 'cards', 'usbLinks'] as const
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
// key order is not a change
const stable = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (isObj(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x))

/** What each device of the rack has to become, or why the list cannot be taken */
export function rackPatches(entries: RackEntry[], rows: RackRow[]): { patches: RackPatch[] } | { error: string } {
  const bySlug = new Map(rows.map((r) => [r.slug, r]))
  const unknown = entries.find((e) => !bySlug.has(e.device))
  if (unknown) return { error: `rack: "${unknown.device}" is not a device of the rack in Inventory — add it there, or keep the id it has` }
  const listed = new Set(entries.map((e) => e.device))
  const gone = rows.find((r) => !listed.has(r.slug))
  if (gone) return { error: `rack: "${gone.slug}" can only be taken out in Inventory` }

  const patches: RackPatch[] = []
  for (const e of entries) {
    const row = bySlug.get(e.device) as RackRow
    // keys this form knows nothing about stay as they are
    const layout: Record<string, unknown> = isObj(row.layout) ? { ...row.layout } : {}
    for (const k of LAYOUT) { if (e[k] === undefined) delete layout[k]; else layout[k] = e[k] }
    const data: Record<string, unknown> = {}
    const name = e.title?.trim()
    if (name && name !== row.name) data.name = name
    if (e.template !== row.templateId) data.templateId = e.template
    if (stable(layout) !== stable(row.layout ?? {})) data.layout = Object.keys(layout).length ? layout : null
    if (stable(e.metrics ?? {}) !== stable(row.metrics ?? {})) data.metrics = e.metrics ?? null
    if (Object.keys(data).length) patches.push({ id: row.id, slug: row.slug, data })
  }
  return { patches }
}
