// The shape a drawn part has of its own. Face.tsx draws every connector at its real size in millimetres of the
// panel and never deforms it, so a box of the wrong shape leaves empty room around the part — the thing you drag
// grows while the socket inside it stays put. The editor uses these proportions to keep an element's box the
// shape of the part it holds, so the box IS the part.
// The numbers are the real connector sizes, the same ones Face.tsx draws from (one rack unit = 44.45 mm).
import type { FaceElement } from '@/lib/face/types'

/** width / height of one connector */
const ONE: Record<string, number> = {
  rj45: 0.29 / 0.245,       // RJ-45 14 × 12 mm
  sfp: 0.32 / 0.2,          // SFP / SFP+ cage
  usbA: 0.3 / 0.13,
  usbB: 0.25 / 0.23,
  usbMini: 0.17 / 0.08,
  usbMicro: 0.2 / 0.06,
  usbC: 0.2 / 0.07,
  dsub: 0.6 / 0.26,         // DE-9 / DE-15 shell
  sasHd: 0.26 / 0.23,       // mini-SAS HD SFF-8644
  sas8088: 0.42 / 0.18,     // mini-SAS SFF-8088 and SCSI VHDCI
  inlet: 0.52 / 0.44,       // C14 mains inlet
  round: 1,                 // a round socket, button or grille
  esata: 2.6,
  rocker: 0.75,
}

const USB: Record<string, number> = { a: ONE.usbA, b: ONE.usbB, mini: ONE.usbMini, micro: ONE.usbMicro, c: ONE.usbC }

/** the shape of one cell of an element, before its ports are counted */
function cell(e: FaceElement): number | null {
  switch (e.type) {
    case 'nic': case 'bmc': case 'mgmt': case 'console': return ONE.rj45
    case 'sfp': return ONE.sfp
    case 'usb': return USB[e.variant ?? 'a'] ?? ONE.usbA
    case 'vga': case 'serial': return ONE.dsub
    case 'sas': return e.variant === '8088' ? ONE.sas8088 : ONE.sasHd
    case 'scsi': return ONE.sas8088
    case 'esata': return ONE.esata
    case 'ps2': return ONE.round
    case 'power': return e.variant === 'dc' ? ONE.round
      : e.side === 'left' || e.side === 'right' ? 1 / ONE.inlet : ONE.inlet
    case 'switch': return ONE.rocker
    case 'button': case 'antenna': return ONE.round
    case 'vent': return e.variant === 'round' ? ONE.round : null
    // a plate, a tile, a grille, a caption, a slot, drive bays, a control panel, a fan block, an I/O module and
    // an optical drive are drawn to whatever place the layout gives them — they have no shape of their own
    default: return null
  }
}

/** how many cells the element puts along its width and its height */
function grid(e: FaceElement): { cols: number; rows: number } {
  const n = Math.max(1, e.type === 'ps2' ? (e.names?.length ?? e.count ?? 2)
    : e.type === 'sas' || e.type === 'scsi' ? (e.names?.length ?? e.count ?? 1)
    : e.count ?? 1)
  const rows = Math.max(1, Math.min(n, e.rows ?? 1))
  return { cols: Math.ceil(n / rows), rows }
}

/** Width / height the element wants, in real proportions; null when it has no shape of its own. */
export function partAspect(e: FaceElement): number | null {
  if (e.image) return null          // a picture of your own is drawn to the box, whatever its shape
  const one = cell(e)
  if (one === null) return null
  const { cols, rows } = grid(e)
  return (one * cols) / rows
}

/** The height, in percent of the panel, that gives `w` percent of width the element's own shape.
 *  A 19-inch panel is 482.6 mm wide and one rack unit is 44.45 mm tall, so the two axes are not interchangeable. */
export function heightForAspect(w: number, aspect: number, units: number): number {
  return (w * 482.6) / (aspect * 44.45 * Math.max(0.1, units))
}
