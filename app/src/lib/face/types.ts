// A device face (front or rear panel) as a list of elements placed on the panel.
// Coordinates are percent of the panel: x and w of its width, y and h of its height, so one layout draws the same
// in the rack view, the template gallery and the template editor. A template may carry its own `layout`
// (drawn after the real machine, e.g. traced over a vendor drawing in the editor); without one the layout is
// built from the template's counts by lib/face/auto.ts.

export type ElementType =
  | 'bays'      // drive bays: count, cols, rows, orientation, first (number of the first bay)
  | 'psu'       // hot-plug power supply: inlet, fan grille, label
  | 'power'     // a bare power inlet (switches, routers, fixed supplies)
  | 'nic'       // RJ-45 network ports: count in a row (label = prefix, ports numbered from `first`)
  | 'sfp'       // SFP / SFP+ cages: count
  | 'bmc'       // management port of the server (iDRAC, iLO, IPMI) — RJ-45 with its name
  | 'mgmt'      // out-of-band management port of a switch or router
  | 'console'   // console port (RJ-45 or serial)
  | 'usb'       // USB ports: count, stacked when the box is taller than wide
  | 'vga'
  | 'serial'
  | 'slot'      // PCIe slot or riser: label, e.g. "PCIe 1"
  | 'fan'       // fan with grille
  | 'vent'      // ventilation grille
  | 'panel'     // control panel: power button, status LEDs; lcd: true adds the small LCD
  | 'optical'   // optical drive
  | 'io'        // I/O module of a disk shelf: label and SAS ports (count)
  | 'antenna'   // antenna connector (wireless routers)
  | 'label'     // text on the panel
  | 'button'    // a single button or switch (reset, UID)
  | 'switch'    // a rocker power switch
  | 'plate'     // the maker's nameplate: label = maker, names[0] = model; PWR / FAULT lights
  | 'leds'      // a row of status LEDs: count (power, fault, activity…)
  | 'sas'       // SAS ports (mini-SAS SFF-8088 / HD SFF-8644): count, names = their captions (IN, OUT…)

export interface FaceElement {
  type: ElementType
  x: number
  y: number
  w: number
  h: number
  label?: string
  count?: number
  first?: number
  cols?: number
  rows?: number
  orientation?: 'horizontal' | 'vertical'
  /** bays: number down the columns first (Dell 1U: 0 over 1) instead of along the rows */
  order?: 'row' | 'column'
  lcd?: boolean
  /** psu: fans in it (0 — no grille); fan: blades drawn */
  fans?: number
  /** psu: has a rocker power switch */
  rocker?: boolean
  /** io / sas / nic: caption of each port, e.g. IN, OUT */
  names?: string[]
}

/** `aspect` — width / height of a tower's face (rack devices take theirs from the units) */
export interface FaceLayout { front: FaceElement[]; rear: FaceElement[]; aspect?: number; aspectRear?: number }

export const ELEMENT_TYPES: ElementType[] = [
  'bays', 'psu', 'power', 'nic', 'sfp', 'bmc', 'mgmt', 'console', 'usb', 'vga', 'serial', 'slot', 'fan', 'vent',
  'panel', 'optical', 'io', 'antenna', 'label', 'button', 'switch', 'leds', 'sas', 'plate',
]

const num = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi

/** Validates one element from a template file or the editor; returns it cleaned, or null. */
export function cleanElement(raw: unknown): FaceElement | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Record<string, unknown>
  if (!ELEMENT_TYPES.includes(e.type as ElementType)) return null
  if (!num(e.x, -1, 101) || !num(e.y, -1, 101) || !num(e.w, 0.1, 102) || !num(e.h, 0.1, 102)) return null
  const out: FaceElement = { type: e.type as ElementType, x: +(e.x as number).toFixed(2), y: +(e.y as number).toFixed(2), w: +(e.w as number).toFixed(2), h: +(e.h as number).toFixed(2) }
  if (typeof e.label === 'string' && e.label.trim()) out.label = e.label.trim().slice(0, 40)
  for (const k of ['count', 'first', 'cols', 'rows'] as const) if (num(e[k], 0, 128) && Number.isInteger(e[k])) out[k] = e[k] as number
  if (e.orientation === 'horizontal' || e.orientation === 'vertical') out.orientation = e.orientation
  if (e.order === 'row' || e.order === 'column') out.order = e.order
  if (e.lcd === true) out.lcd = true
  if (num(e.fans, 0, 4) && Number.isInteger(e.fans)) out.fans = e.fans as number
  if (e.rocker === true) out.rocker = true
  if (Array.isArray(e.names)) out.names = e.names.filter((n): n is string => typeof n === 'string').map((n) => n.trim().slice(0, 12)).slice(0, 16)
  return out
}

export function cleanLayout(raw: unknown): FaceLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const side = (v: unknown) => (Array.isArray(v) ? v.slice(0, 200).map(cleanElement).filter((x): x is FaceElement => !!x) : [])
  const front = side(r.front), rear = side(r.rear)
  if (!front.length && !rear.length) return undefined
  const aspect = typeof r.aspect === 'number' && r.aspect >= 0.2 && r.aspect <= 4 ? +r.aspect.toFixed(3) : undefined
  const ar = typeof r.aspectRear === 'number' && r.aspectRear >= 0.2 && r.aspectRear <= 4 ? +r.aspectRear.toFixed(3) : undefined
  return { front, rear, ...(aspect ? { aspect } : {}), ...(ar ? { aspectRear: ar } : {}) }
}
