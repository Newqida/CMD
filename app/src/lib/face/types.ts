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
  | 'sas'       // SAS ports (mini-SAS SFF-8088 / HD SFF-8644): count, names = their captions (IN, OUT…); variant hd|8088
  | 'scsi'      // SCSI VHDCI / HD68 ports of older shelves and tape units: count, names
  | 'frame'     // the dark plate ports stand on; with one of these on a side no plate is drawn there by itself
  | 'tile'      // a plate behind a group of controls (power, USB, VGA, LCD): put it FIRST so it sits behind them
  | 'ps2'       // PS/2 keyboard / mouse sockets (older servers): count, names (KB, MS)
  | 'esata'     // eSATA ports (desktop NAS, older servers): count
  | 'display'   // two-digit 7-segment status display (shelf I/O modules: error code, two green bars when fine)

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
  /** io: its ports spread across the module at even distances (Dell MD12xx: debug … IN … OUT), not packed at the right */
  spread?: boolean
  /** psu: fans in it (0 — no grille); fan: blades drawn */
  fans?: number
  /** psu: has a rocker power switch */
  rocker?: boolean
  /** io / sas / nic: caption of each port, e.g. IN, OUT */
  names?: string[]
  /** a caption of your own above the part (any type) */
  title?: string
  /** a picture of your own drawn instead of the standard part: the id of an uploaded PNG */
  image?: string
  /** turn the element on the panel, in degrees (0, 90, 180, 270 or anything in between) */
  rotate?: number
  /** psu / power: the side the mains inlet sits on (Dell draws it left, HPE right); default left */
  side?: 'left' | 'right'
  /** usb: a|b|mini|micro|c · sas: hd (square SFF-8644) | 8088 (wide) · slot: full|low|slim */
  variant?: string
  /** the size of this element's captions: 1 — as everywhere on the panel, 2 — twice as big (0.4 … 3) */
  font?: number
  /** which side of the part its caption sits on; default above, 'bottom' puts it under (where the room is) */
  cap?: 'top' | 'bottom'
  /** how solid the part is drawn, 0 … 1 (absent — solid) */
  opacity?: number
}

/** `aspect` — width / height of the face of a device that is not rack-mounted (a tower or a desktop box);
 *  rack devices take their proportions from their height in units.
 *  `widthMm` — the real width of that face, so the editor can measure its parts in millimetres
 *  (a rack panel is always 482.6 mm wide, a desktop box is whatever the datasheet says). */
export type FaceSide = 'front' | 'rear'
/** `ears` — the sides of a rack device whose drawing covers the mounting ears as well (Dell keeps the power button
 *  in one): that side is 482.6 mm wide. Any other side is the case alone, 440 mm, and the ears are put beside it. */
export interface FaceLayout { front: FaceElement[]; rear: FaceElement[]; aspect?: number; aspectRear?: number; widthMm?: number; ears?: FaceSide[] }

export const ELEMENT_TYPES: ElementType[] = [
  'bays', 'psu', 'power', 'nic', 'sfp', 'bmc', 'mgmt', 'console', 'usb', 'vga', 'serial', 'slot', 'fan', 'vent',
  'panel', 'optical', 'io', 'antenna', 'label', 'button', 'switch', 'leds', 'sas', 'plate', 'scsi', 'display', 'esata', 'ps2', 'tile', 'frame',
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
  if (e.side === 'left' || e.side === 'right') out.side = e.side
  if (num(e.rotate, -360, 360)) out.rotate = Math.round(e.rotate as number)
  if (typeof e.title === 'string' && e.title.trim()) out.title = e.title.trim().slice(0, 40)
  if (typeof e.image === 'string' && /^[a-f0-9]{8,40}$/.test(e.image)) out.image = e.image
  if (typeof e.variant === 'string' && /^[a-z0-9-]{1,8}$/.test(e.variant)) out.variant = e.variant
  if (num(e.font, 0.4, 3) && e.font !== 1) out.font = +(e.font as number).toFixed(2)
  if (e.cap === 'bottom') out.cap = 'bottom'
  if (num(e.opacity, 0, 1) && e.opacity !== 1) out.opacity = +(e.opacity as number).toFixed(2)
  if (Array.isArray(e.names)) out.names = e.names.filter((n): n is string => typeof n === 'string').map((n) => n.trim().slice(0, 12)).slice(0, 16)
  return out
}

export function cleanLayout(raw: unknown): FaceLayout | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const side = (v: unknown) => (Array.isArray(v) ? v.slice(0, 200).map(cleanElement).filter((x): x is FaceElement => !!x) : [])
  const front = side(r.front), rear = side(r.rear)
  if (!front.length && !rear.length) return undefined
  const aspect = typeof r.aspect === 'number' && r.aspect >= 0.2 && r.aspect <= 20 ? +r.aspect.toFixed(3) : undefined
  const ar = typeof r.aspectRear === 'number' && r.aspectRear >= 0.2 && r.aspectRear <= 20 ? +r.aspectRear.toFixed(3) : undefined
  const wmm = typeof r.widthMm === 'number' && r.widthMm >= 20 && r.widthMm <= 1200 ? +r.widthMm.toFixed(1) : undefined
  const ears = (Array.isArray(r.ears) ? r.ears : []).filter((s, i, a): s is FaceSide => (s === 'front' || s === 'rear') && a.indexOf(s) === i)
  return { front, rear, ...(ears.length ? { ears } : {}), ...(aspect ? { aspect } : {}), ...(ar ? { aspectRear: ar } : {}), ...(wmm ? { widthMm: wmm } : {}) }
}
