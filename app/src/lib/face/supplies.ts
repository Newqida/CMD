import type { FaceElement } from './types'

/**
 * A power supply is one `psu` element, or — where its inlet, fan and handle stand on their exact places — a `tile`
 * with a `PSU n` label and the parts inside it. This finds the second kind: which supply each of those elements
 * belongs to, so the readings of the supply land on it the same way. A lone `PSU` is the first one.
 */
export function supplyOf(elements: FaceElement[]): Map<FaceElement, string> {
  const out = new Map<FaceElement, string>()
  const holds = (t: FaceElement, e: FaceElement) => {
    const x = e.x + e.w / 2, y = e.y + e.h / 2
    return x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h
  }
  const tiles = elements.filter((e) => e.type === 'tile')
  for (const l of elements) {
    const m = l.type === 'label' ? /^PSU(?: (\d+))?$/.exec(l.label ?? '') : null
    if (!m) continue
    const tile = tiles.filter((t) => holds(t, l)).sort((a, b) => a.w * a.h - b.w * b.h)[0]
    if (!tile) continue
    const key = `PSU ${m[1] ?? 1}`
    for (const e of elements) if (e === tile || e === l || ((e.type === 'power' || e.type === 'vent') && holds(tile, e))) out.set(e, key)
  }
  return out
}
