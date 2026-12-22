// What place a device takes in a rack and what is already taken: used by the rack drawing (dragging), the device
// form (picking a unit) and the server, which refuses two devices in one place whoever asks. Pure, no database.
import { TEMPLATES, quartersOf } from '@/lib/devices'

export interface Standing {
  id: number; name: string; templateId: string | null; positionU: number | null
  rackSlot?: number | null; face: string | null; rackId: number | null
}
export type RackSide = 'front' | 'rear'

export const unitsOf = (d: { templateId: string | null }) => (d.templateId && TEMPLATES[d.templateId]?.units) || 1
/** the highest unit it reaches */
export const topOf = (d: Standing) => (d.positionU as number) + unitsOf(d) - 1

/** Full-depth devices (servers, shelves) are seen from both sides; others only from the face they are mounted on. */
export const fullDepth = (templateId: string | null) => {
  const k = templateId ? TEMPLATES[templateId]?.kind : undefined
  return k === 'server' || k === 'shelf' || k === 'blade' || k === 'tower'
}
/** a tower with no rack height of its own only ever stands beside the rack */
export const mountable = (templateId: string | null) => {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  return !(tpl?.kind === 'tower' && tpl.units === 0)
}
export const onSide = (d: Standing, side: RackSide) => !d.face || d.face === side || fullDepth(d.templateId)

// A box narrower than the rack takes some of the four quarters of its unit; `rackSlot` is the first of them, counted
// from the left as seen from the front. From the rear the same box sits mirrored.
export const quarters = (d: { templateId: string | null }) => quartersOf(d.templateId)
export const slotOf = (d: { templateId: string | null; rackSlot?: number | null }) => {
  const q = quarters(d)
  return q < 4 ? Math.max(0, Math.min(4 - q, d.rackSlot ?? 0)) : 0
}

/** The first device already standing where `d` would stand at `bottom` (and in quarter `slot`), on a side they share */
export function takenBy<T extends Standing>(all: T[], d: Standing, bottom: number, slot = slotOf(d)): T | null {
  const t = bottom + unitsOf(d) - 1
  const q = quarters(d)
  return all.find((o) => o.id !== d.id && o.positionU !== null && (['front', 'rear'] as RackSide[]).some((s) => onSide(o, s) && onSide(d, s))
    && o.positionU <= t && bottom <= topOf(o) && slotOf(o) < slot + q && slot < slotOf(o) + quarters(o)) ?? null
}

/** Where on the shelf at `bottom` the device fits: the place it has when that is free, else the first free one from the
 *  left; null — nowhere, or it does not fit under the top of the rack */
export function freeSlot(all: Standing[], d: Standing, bottom: number, heightU: number): number | null {
  if (bottom < 1 || bottom + unitsOf(d) - 1 > heightU) return null
  const own = slotOf(d)
  const tries = [own, ...Array.from({ length: 5 - quarters(d) }, (_, i) => i).filter((i) => i !== own)]
  return tries.find((s) => !takenBy(all, d, bottom, s)) ?? null
}

/** who stands in a unit, from the left */
export const inUnit = <T extends Standing>(all: T[], u: number): T[] =>
  all.filter((o) => o.positionU !== null && o.positionU <= u && u <= topOf(o)).sort((a, b) => slotOf(a) - slotOf(b))
