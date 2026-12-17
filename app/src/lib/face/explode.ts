// Taking a composite element apart. A drawn panel may carry one element that stands for a whole assembly — a
// hot-plug supply (its nameplate, its fan grille and its mains inlet in one tile), a maker's plate, a row of
// identical ports. That is convenient while the panel is being traced and in the way afterwards: the owner wants
// each piece where the real one sits, in its own size. `explode` gives back the pieces of such an element, each
// with its own place inside the box the element had, so the editor can replace one element with all of them.
// Returns null for an element that has nothing to take apart.
import type { FaceElement, ElementType } from '@/lib/face/types'

/** width / height of an element in real proportions — the same rule Face.tsx draws it by */
const realAspect = (e: FaceElement, units: number) => (e.w * 482.6) / (e.h * 44.45 * Math.max(1, units))

/** a piece inside the parent box: share of its width / height, measured from its top left corner */
const piece = (p: FaceElement, part: Partial<FaceElement> & { type: ElementType }, fx: number, fy: number, fw: number, fh: number): FaceElement => ({
  ...(p.font ? { font: p.font } : {}),
  ...part,
  x: +(p.x + p.w * fx).toFixed(2),
  y: +(p.y + p.h * fy).toFixed(2),
  w: +(p.w * fw).toFixed(2),
  h: +(p.h * fh).toFixed(2),
})

/** the pieces a hot-plug supply is drawn from: its plate, its name, the fan grille, the mains inlet and,
 *  where the unit has one, its rocker switch. They sit where the whole tile used to draw them. */
function psuParts(e: FaceElement, units: number): FaceElement[] {
  const inletLeft = e.side !== 'right'
  // a supply standing on its end (its face taller than wide) holds the grille over the inlet, not beside it
  const tall = realAspect(e, units) < 1.1
  const parts: FaceElement[] = [
    piece(e, { type: 'tile' }, 0, 0, 1, 1),
    piece(e, { type: 'label', label: e.label ?? 'PSU' }, 0.07, 0.05, 0.86, 0.2),
  ]
  const inlet = { type: 'power' as const, ...(e.side ? { side: e.side } : {}), ...(e.variant ? { variant: e.variant } : {}) }
  if (e.fans === 0) {
    // no grille on this unit: the inlet takes the whole body
    parts.push(piece(e, inlet, tall ? 0.2 : 0.28, 0.3, tall ? 0.6 : 0.44, 0.62))
  } else if (tall) {
    // a supply standing on its end: the mains inlet at the top, the air outlet under it, as the units are built
    parts.push(piece(e, inlet, 0.2, 0.29, 0.6, 0.3))
    parts.push(piece(e, { type: 'vent', variant: 'round' }, 0.18, 0.62, 0.64, 0.3))
  } else {
    parts.push(piece(e, { type: 'vent', variant: 'round' }, inletLeft ? 0.56 : 0.06, 0.3, 0.38, 0.62))
    parts.push(piece(e, inlet, inletLeft ? 0.06 : 0.48, 0.3, 0.46, 0.62))
  }
  if (e.rocker) parts.push(piece(e, { type: 'switch' }, inletLeft ? 0.56 : 0.06, 0.74, 0.18, 0.2))
  return parts
}

/** the pieces of a maker's plate: the plate itself, the maker and the model on it */
function plateParts(e: FaceElement): FaceElement[] {
  const parts = [piece(e, { type: 'tile' }, 0, 0, 1, 1), piece(e, { type: 'label', label: e.label ?? '', font: e.font ?? 1.6 }, 0.06, 0.18, 0.88, 0.3)]
  if (e.names?.[0]) parts.push(piece(e, { type: 'label', label: e.names[0], font: e.font ?? 1.2 }, 0.06, 0.52, 0.88, 0.3))
  return parts
}

/** one element per port of a row (or column) of identical ports, each keeping its number and its caption */
function portParts(e: FaceElement): FaceElement[] {
  const n = Math.max(1, e.count ?? 1)
  const rows = Math.max(1, e.rows ?? 1)
  const cols = Math.ceil(n / rows)
  const first = e.first ?? (e.type === 'bays' ? 0 : 1)
  const down = e.orientation === 'vertical' || rows > 1
  return Array.from({ length: n }, (_, i) => {
    const col = down ? Math.floor(i / rows) : i % cols
    const row = down ? i % rows : Math.floor(i / cols)
    return piece(e, {
      type: e.type, count: 1, first: first + i, variant: e.variant,
      ...(e.names?.[i] ? { label: e.names[i] } : e.label ? { label: `${e.label}${n > 1 ? first + i : ''}` } : {}),
    }, col / cols, row / rows, 1 / cols, 1 / rows)
  })
}

/** one element per fan module of a fan block */
function fanParts(e: FaceElement, units: number): FaceElement[] {
  const n = Math.max(1, e.fans ?? 1)
  const wide = realAspect(e, units) >= 1
  const base = Number(e.label?.match(/(\d+)$/)?.[1] ?? 1)
  const stem = e.label?.replace(/\s*\d+$/, '') || 'Fan'
  return Array.from({ length: n }, (_, i) => piece(e, { type: 'fan', label: `${stem} ${base + i}` },
    wide ? i / n : 0, wide ? 0 : i / n, wide ? 1 / n : 1, wide ? 1 : 1 / n))
}

const MANY: ElementType[] = ['nic', 'sfp', 'usb', 'ps2', 'esata', 'bays']

/** true when this element is drawn from pieces that could stand on their own */
export function canExplode(e: FaceElement): boolean {
  if (e.image) return false
  if (e.type === 'psu') return true
  if (e.type === 'plate') return true
  if (e.type === 'fan') return (e.fans ?? 1) > 1
  if (e.type === 'sas' || e.type === 'scsi') return (e.names?.length ?? e.count ?? 1) > 1
  return MANY.includes(e.type) && (e.count ?? 1) > 1
}

export function explode(e: FaceElement, units = 1): FaceElement[] | null {
  if (!canExplode(e)) return null
  if (e.type === 'psu') return psuParts(e, units)
  if (e.type === 'plate') return plateParts(e)
  if (e.type === 'fan') return fanParts(e, units)
  if (e.type === 'sas' || e.type === 'scsi') {
    const names = e.names?.length ? e.names : Array.from({ length: e.count ?? 1 }, (_, i) => `${i + 1}`)
    return names.map((n, i) => piece(e, { type: e.type, names: [n], count: 1, variant: e.variant }, i / names.length, 0, 1 / names.length, 1))
  }
  return portParts(e)
}
