// What place a device takes in a rack and what is already taken: used by the rack drawing (dragging), the device
// form (picking a unit) and the server, which refuses two devices in one place whoever asks. Pure, no database.
import { TEMPLATES, boxMm } from '@/lib/devices'
import { CASE_MM } from '@/lib/face/auto'

export interface Standing {
  id: number; name: string; templateId: string | null; positionU: number | null
  rackMm?: number | null; face: string | null; rackId: number | null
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

// A box narrower than the rack stands on a shelf anywhere along it: `rackMm` is its left side, in millimetres from the left
// post as seen from the front. From the rear the same box sits mirrored.

/** room left between two boxes, and drawn around the one being moved: hands and cables have to get in */
export const GAP_MM = 20
/** how wide it is; the whole width for a rack device */
export const widthOf = (d: { templateId: string | null }) => boxMm(d.templateId) ?? CASE_MM
export const narrow = (d: { templateId: string | null }) => boxMm(d.templateId) !== null
export const leftOf = (d: { templateId: string | null; rackMm?: number | null }) =>
  narrow(d) ? Math.max(0, Math.min(CASE_MM - widthOf(d), d.rackMm ?? 0)) : 0

/** The first device already standing where `d` would stand at `bottom` (with its left side at `left`), on a side they share */
export function takenBy<T extends Standing>(all: T[], d: Standing, bottom: number, left = leftOf(d)): T | null {
  return inTheWay(all, d, bottom).find((o) => leftOf(o) < left + widthOf(d) && left < leftOf(o) + widthOf(o)) ?? null
}

/** who shares its units and its side of the rack */
function inTheWay<T extends Standing>(all: T[], d: Standing, bottom: number): T[] {
  const t = bottom + unitsOf(d) - 1
  return all.filter((o) => o.id !== d.id && o.positionU !== null && (['front', 'rear'] as RackSide[]).some((s) => onSide(o, s) && onSide(d, s)) && o.positionU <= t && bottom <= topOf(o))
}

/** Where on the shelf at `bottom` the device fits: the place it has when that is free, else the first one from the left
 *  with room around it, else any it goes into; null — nowhere, or it does not fit under the top of the rack */
export function freeSlot(all: Standing[], d: Standing, bottom: number, heightU: number): number | null {
  if (bottom < 1 || bottom + unitsOf(d) - 1 > heightU) return null
  const free = (x: number) => x >= 0 && x + widthOf(d) <= CASE_MM && !takenBy(all, d, bottom, x)
  const beside = inTheWay(all, d, bottom).sort((a, b) => leftOf(a) - leftOf(b))
  const after = (gap: number) => [0, ...beside.map((o) => leftOf(o) + widthOf(o) + gap)]
  const roomy = (x: number) => free(x) && beside.every((o) => leftOf(o) >= x + widthOf(d) + GAP_MM || leftOf(o) + widthOf(o) + GAP_MM <= x)
  return (d.rackMm != null && free(leftOf(d)) ? leftOf(d) : undefined) ?? after(GAP_MM).find(roomy) ?? after(0).find(free) ?? null
}

/** Where a box let go at `left` comes to stand: at the end of the shelf, in its middle or beside a neighbour when it is
 *  close to one of them, else where it is, to the centimetre. */
export function snap(all: Standing[], d: Standing, bottom: number, left: number): number {
  const w = widthOf(d), most = CASE_MM - w, at = Math.max(0, Math.min(most, left))
  const near = [0, most, Math.round(most / 2), ...inTheWay(all, d, bottom).flatMap((o) => [leftOf(o) + widthOf(o) + GAP_MM, leftOf(o) - GAP_MM - w])]
    .filter((x) => x >= 0 && x <= most && Math.abs(x - at) <= GAP_MM && !takenBy(all, d, bottom, x)).sort((a, b) => Math.abs(a - at) - Math.abs(b - at))[0]
  return near ?? Math.min(most, Math.round(at / 10) * 10)
}

/** left edge and width on a side of the rack, percent of the room between the posts */
export function across(d: { templateId: string | null; rackMm?: number | null }, side: RackSide, left = leftOf(d), around = 0): { left: string; width: string } {
  const w = widthOf(d), from = Math.max(0, left - around), to = Math.min(CASE_MM, left + w + around)
  const pct = (mm: number) => `${+((mm / CASE_MM) * 100).toFixed(3)}%`
  return { left: pct(side === 'front' ? from : CASE_MM - to), width: pct(to - from) }
}

/** who stands in a unit, from the left */
export const inUnit = <T extends Standing>(all: T[], u: number): T[] =>
  all.filter((o) => o.positionU !== null && o.positionU <= u && u <= topOf(o)).sort((a, b) => leftOf(a) - leftOf(b))
