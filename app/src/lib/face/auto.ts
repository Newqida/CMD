// The standard layout built from a template's counts, for templates without a drawn `layout`.
// Proportions follow the two reference machines of the site: Dell R610 for a 1U server (control panel and
// drives in front; risers over the I/O row and two supplies on the right at the back) and HPE D3710 for a
// 2U disk shelf (fan, I/O modules, fan, supplies). Taller machines repeat the 2U proportions.
import type { DeviceTemplate, ServerTemplate, ShelfTemplate, SwitchTemplate, RouterTemplate } from '@/lib/devices'
import type { FaceElement, FaceLayout } from './types'

const PAD = 1.2          // gap to the panel edge, % of width
const GAP = 1            // gap between elements, % of width
const PSU_W = 17         // a hot-plug supply, % of a 1U panel width (R610: about 1/6)

/** lays elements of the given relative widths along a row from x0 to x1, centred vertically in [y, y+h] */
function row(items: { el: Omit<FaceElement, 'x' | 'w' | 'y' | 'h'>; w: number; h?: number }[], x0: number, x1: number, y: number, h: number): FaceElement[] {
  if (!items.length) return []
  const total = items.reduce((s, i) => s + i.w, 0) + GAP * (items.length - 1)
  const k = total > x1 - x0 ? (x1 - x0) / total : 1
  const spare = x1 - x0 - total * k
  const gap = GAP * k + (items.length > 1 ? spare / (items.length - 1) : 0)
  let x = items.length > 1 ? x0 : x0 + spare / 2
  return items.map((i) => {
    const w = i.w * k
    const ih = i.h ?? h
    const el = { ...i.el, x, w, y: y + (h - ih) / 2, h: ih } as FaceElement
    x += w + gap
    return el
  })
}

/** the I/O row of a server: BMC, serial, VGA, USB, NICs — in the order Dell and HPE put them */
function ioRow(tpl: ServerTemplate, x0: number, x1: number, y: number, h: number): FaceElement[] {
  const b = tpl.back
  const items: { el: Omit<FaceElement, 'x' | 'w' | 'y' | 'h'>; w: number; h?: number }[] = []
  items.push({ el: { type: 'bmc', label: b.bmc.label }, w: 6 })
  if (b.serial) items.push({ el: { type: 'serial' }, w: 7 })
  if (b.vga) items.push({ el: { type: 'vga' }, w: 7 })
  if (b.usb > 0) items.push({ el: { type: 'usb', count: b.usb }, w: 4 })
  if (b.nics.count > 0) items.push({ el: { type: 'nic', count: b.nics.count, label: b.nics.prefix, first: 1 }, w: 5.6 * b.nics.count })
  return row(items, x0, x1, y, h)
}

function serverRear(tpl: ServerTemplate): FaceElement[] {
  const b = tpl.back
  const n = Math.max(1, b.psus.count)
  const place = b.psus.place
  const unit = 100 / Math.max(1, tpl.units)           // height of one rack unit, % of the panel
  const out: FaceElement[] = []
  const psu = (i: number, x: number, y: number, h: number, w = PSU_W) => out.push({ type: 'psu', label: `PSU ${i + 1}`, x, y, w, h })
  let x0 = PAD, x1 = 100 - PAD
  // supplies
  if (place === 'sides') {
    psu(0, PAD, 100 - unit + 4, unit - 8, PSU_W - 2)
    if (n > 1) psu(1, 100 - PAD - (PSU_W - 2), 100 - unit + 4, unit - 8, PSU_W - 2)
    x0 = PAD + PSU_W - 2 + GAP
    x1 = n > 1 ? 100 - PAD - (PSU_W - 2) - GAP : x1
  } else if (place === 'stack' || tpl.units === 1) {
    if (place === 'stack') {
      const h = (100 - 8) / n
      for (let i = 0; i < n; i++) psu(i, 100 - PAD - PSU_W, 4 + i * h, h - 2)
      x1 = 100 - PAD - PSU_W - GAP
    } else {
      for (let i = 0; i < n; i++) psu(i, 100 - PAD - (n - i) * PSU_W - (n - i - 1) * GAP, 6, 88)
      x1 = 100 - PAD - n * PSU_W - n * GAP
    }
  }
  // the bottom unit: I/O row (and the supplies side by side for 2U+ when nothing else was said)
  let ioX1 = x1
  if (tpl.units > 1 && !place) {
    for (let i = 0; i < n; i++) psu(i, 100 - PAD - (n - i) * PSU_W - (n - i - 1) * GAP, 100 - unit + 4, unit - 8)
    ioX1 = 100 - PAD - n * PSU_W - n * GAP
  }
  const ioTop = 100 - (tpl.units > 1 ? unit : 52)
  out.push(...ioRow(tpl, x0, ioX1, ioTop + 4, (tpl.units > 1 ? unit : 52) - 10))
  // risers above: one row per unit except the bottom one (at most three), slots spread over the width
  const slots = b.slots
  if (slots.length) {
    const rows = tpl.units > 1 ? Math.min(3, Math.max(1, Math.ceil(slots.length / 3)), tpl.units * 2 - 1) : 1
    const areaH = ioTop - 4
    const perRow = Math.ceil(slots.length / rows)
    for (let r = 0; r < rows; r++) {
      const inRow = slots.slice(r * perRow, (r + 1) * perRow)
      const rh = areaH / rows
      out.push(...row(inRow.map((s) => ({ el: { type: 'slot' as const, label: `PCIe ${s}` }, w: 30 })), x0, x1, 4 + r * rh, rh - 2))
    }
  }
  return out
}

function serverFront(tpl: ServerTemplate): FaceElement[] {
  const f = tpl.front
  const out: FaceElement[] = []
  const tall = tpl.units > 1
  const wide = !tall && (f.lcd || !!f.optical)
  // control panel on the left: the R610 has the LCD and the optical drive there
  const panelW = wide ? 22 : 7
  if (wide) {
    out.push({ type: 'panel', x: PAD, y: 5, w: panelW, h: f.optical ? 44 : 90, lcd: f.lcd })
    if (f.optical) out.push({ type: 'optical', x: PAD, y: 54, w: panelW, h: 40, label: 'DVD' })
  } else {
    out.push({ type: 'panel', x: PAD, y: 5, w: panelW, h: 90, lcd: f.lcd })
  }
  // USB and VGA on the right ear
  const right = 100 - PAD - 5
  const io = row([
    ...(f.usb > 0 ? [{ el: { type: 'usb' as const, count: Math.min(2, f.usb) }, w: 5, h: tall ? 18 : 40 }] : []),
    ...(f.vga ? [{ el: { type: 'vga' as const }, w: 5, h: tall ? 14 : 34 }] : []),
  ], right, 100 - PAD, 0, 100)
  // stacked vertically: the right ear is narrow
  io.forEach((e, i) => { e.x = right; e.w = 5; e.y = io.length > 1 ? 8 + i * 46 : 30 })
  out.push(...io)
  let x0 = PAD + panelW + GAP
  let y0 = 5, h = 90
  if (tall && f.optical) { out.push({ type: 'optical', x: x0, y: 5, w: right - GAP - x0, h: 100 / tpl.units * 0.32, label: 'DVD' }); y0 = 5 + 100 / tpl.units * 0.32 + 2; h = 95 - y0 }
  out.push({ type: 'bays', x: x0, y: y0, w: right - GAP - x0, h, count: f.bays.count, cols: f.bays.cols, rows: f.bays.rows, first: f.bays.first, orientation: f.bays.orientation })
  return out
}

function shelfFront(tpl: ShelfTemplate): FaceElement[] {
  const b = tpl.front.bays
  return [
    { type: 'panel', x: PAD, y: 5, w: 3, h: 90 },
    { type: 'bays', x: PAD + 4, y: 4, w: 100 - 2 * PAD - 8, h: 92, count: b.count, cols: b.cols, rows: b.rows, first: b.first, orientation: b.orientation },
    { type: 'button', x: 100 - PAD - 3, y: 40, w: 3, h: 20 },
  ]
}

function shelfRear(tpl: ShelfTemplate): FaceElement[] {
  const b = tpl.back
  const mods = b.ioModules
  const out: FaceElement[] = []
  const io = (x: number, w: number) => {
    if (b.stacked || tpl.units > 2 || mods.length > 2) {
      const h = 92 / Math.max(1, mods.length)
      mods.forEach((m, i) => out.push({ type: 'io', label: m, count: b.portsPerModule, x, y: 4 + i * h, w, h: h - 2 }))
    } else {
      out.push(...row(mods.map((m) => ({ el: { type: 'io' as const, label: m, count: b.portsPerModule }, w: 30 })), x, x + w, 4, 92))
    }
  }
  if (b.stacked) {
    // D3710: fan · I/O modules · fan · supplies stacked
    out.push({ type: 'fan', label: 'Fan 1', x: PAD, y: 4, w: 13, h: 92 })
    io(PAD + 14, 45)
    out.push({ type: 'fan', label: 'Fan 2', x: PAD + 60, y: 4, w: 13, h: 92 })
    const h = 92 / Math.max(1, b.psus)
    for (let i = 0; i < b.psus; i++) out.push({ type: 'psu', label: `PSU ${i + 1}`, x: PAD + 74, y: 4 + i * h, w: 100 - 2 * PAD - 74, h: h - 2 })
    return out
  }
  // Dell MD style: a supply (with its fans) at each end, I/O modules between them
  const half = Math.ceil(b.psus / 2)
  for (let i = 0; i < half; i++) out.push({ type: 'psu', label: `PSU ${i + 1}`, x: PAD + i * 18, y: 4, w: 17, h: 92 })
  const right = b.psus - half
  for (let i = 0; i < right; i++) out.push({ type: 'psu', label: `PSU ${half + i + 1}`, x: 100 - PAD - (right - i) * 18 + 1, y: 4, w: 17, h: 92 })
  io(PAD + half * 18, 100 - 2 * PAD - (half + right) * 18)
  return out
}

/** switch / router rear: vents, optional management and console ports, one or two power inlets */
function portBoxRear(tpl: SwitchTemplate | RouterTemplate): FaceElement[] {
  const r = tpl.rear ?? {}
  const out: FaceElement[] = [{ type: 'vent', x: PAD, y: 10, w: 40, h: 80 }]
  const items: { el: Omit<FaceElement, 'x' | 'w' | 'y' | 'h'>; w: number; h?: number }[] = []
  if (r.console) items.push({ el: { type: 'console', label: 'Console' }, w: 5, h: 50 })
  if (r.mgmt) items.push({ el: { type: 'mgmt', label: 'Mgmt' }, w: 5, h: 50 })
  out.push(...row(items, 45, 70, 10, 80))
  const n = Math.max(1, r.power ?? 1)
  for (let i = 0; i < n; i++) out.push({ type: r.psuModules ? 'psu' : 'power', label: n > 1 ? `PSU ${i + 1}` : undefined, x: 100 - PAD - (n - i) * 12 - (n - i - 1) * GAP, y: 10, w: 12, h: 80 })
  return out
}

/** the layout to draw: the template's own if it has one, otherwise the standard one (null — draw the old way) */
export function faceLayout(tpl: DeviceTemplate): FaceLayout | null {
  if (tpl.layout && (tpl.layout.front.length || tpl.layout.rear.length)) {
    const auto = autoLayout(tpl)
    return { ...tpl.layout, front: tpl.layout.front.length ? tpl.layout.front : auto?.front ?? [], rear: tpl.layout.rear.length ? tpl.layout.rear : auto?.rear ?? [] }
  }
  return autoLayout(tpl)
}

export function autoLayout(tpl: DeviceTemplate): FaceLayout | null {
  if (tpl.kind === 'server') return { front: serverFront(tpl), rear: serverRear(tpl) }
  if (tpl.kind === 'shelf') return { front: shelfFront(tpl), rear: shelfRear(tpl) }
  if (tpl.kind === 'switch' || tpl.kind === 'router') return { front: [], rear: portBoxRear(tpl) }
  return null
}

/** A device that is not rack-mounted — a tower or a desktop box — is drawn in its own proportions instead of a
 *  19-inch panel: `aspect` (width / height of the face) comes from its layout. Returns null for rack devices. */
export function faceAspect(tpl: DeviceTemplate, side: 'front' | 'rear'): number | null {
  const standalone = tpl.kind === 'tower' || !!(tpl as { desktop?: boolean }).desktop
  if (!standalone) return null
  const l = tpl.layout
  return (side === 'rear' ? l?.aspectRear : undefined) ?? l?.aspect ?? (tpl.kind === 'tower' ? 0.48 : 4)
}

/** How a standalone face (desktop box, tower) is drawn at its real size: its width in mm (the layout's `widthMm`;
 *  without it a tower is taken as 200 mm and a desktop box as 44 mm tall) and its height in rack units — so a port
 *  on a 141 mm switch is drawn as big as the same port on a 19-inch panel. */
export function standaloneSize(tpl: DeviceTemplate, aspect: number): { units: number; panelMm: number } {
  const given = tpl.layout?.widthMm
  // a tower drawn lying down (wider than tall, e.g. an ML350 in its rack kit) is a 19-inch panel
  const panelMm = given && given > 0 && (tpl.kind !== 'tower' || aspect <= 1.2 || given > 220 || tpl.units < 4) ? given : tpl.kind === 'tower' && aspect > 1.2 ? 482.6 : tpl.kind === 'tower' ? 200 : Math.min(482.6, aspect * 44)
  return { panelMm, units: panelMm / aspect / 44.45 }
}

/** a 19-inch rack: from the edge of one mounting ear to the edge of the other, and the case between them */
export const RACK_MM = 482.6
export const CASE_MM = 440
export const EAR_MM = (RACK_MM - CASE_MM) / 2
/** a mounting ear as a share of the whole width, % */
export const EAR_PCT = (EAR_MM / RACK_MM) * 100

/**
 * The real size of the face as its layout measures it, for every kind of device:
 *  - own     — a tower, a desktop box, a mini-PC on a shelf: its own millimetres, no ears, no rack units;
 *  - ears    — a rack device whose drawing covers its ears;
 *  - case    — a rack device drawn without them: they stand beside the drawing.
 */
export interface Frame { kind: 'own' | 'ears' | 'case'; units: number; panelMm: number; heightMm: number }
export function frameOf(tpl: DeviceTemplate, side: 'front' | 'rear'): Frame {
  const aspect = faceAspect(tpl, side)
  if (aspect) { const s = standaloneSize(tpl, aspect); return { kind: 'own', ...s, heightMm: s.units * 44.45 } }
  const units = Math.max(1, tpl.units)
  if (tpl.width && tpl.width > 0 && tpl.width < 1) {
    const l = tpl.layout, panelMm = l?.widthMm ?? CASE_MM * tpl.width
    const heightMm = l?.aspect ? Math.min(units * 44.45, panelMm / l.aspect) : units * 44.45
    return { kind: 'own', panelMm, heightMm, units: heightMm / 44.45 }
  }
  const ears = !!tpl.layout?.ears?.includes(side)
  return { kind: ears ? 'ears' : 'case', units, panelMm: ears ? RACK_MM : CASE_MM, heightMm: units * 44.45 }
}
