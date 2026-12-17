'use client'
// One device panel drawn from its layout (lib/face). The same drawing is used by the rack view, the template gallery,
// the editor and Infrastructure: in the rack it is only scaled down, never stretched (`--u` = one rack unit).
// Element look follows the owner's drawing spec (HomeLabOS/CMD/design/device-drawing): numbered ports with a breathing
// glow (green — link, amber — slower than the port can do, red — the link was there and is gone, plain — unused),
// VGA/COM as coloured D-shells, square mini-SAS HD vs wide 8088 vs SCSI VHDCI, a 7-segment display on shelf I/O modules,
// fan tiles with the speed, supply tiles (status, value, grille, inlet), the LCD with the model under it.
// With a live `state` every element shows its data; `state.tips` + `state.hover` give tooltips. Every element carries
// `data-anchor` (bay:3, nic:1, sas:A, I/O A:DP-1 …) so CableLayer can draw cables between devices.
import { createContext, useContext, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Fan, Power, Disc3 } from 'lucide-react'
import type { FaceElement } from '@/lib/face/types'

export type Health = 'ok' | 'warn' | 'bad' | 'empty'
/** a port with live data; a plain boolean is "link up" (the preview page) */
export interface PortLive { up: boolean | null; lost?: boolean; activity?: number; warn?: boolean }
type HoverFn = (node: ReactNode) => { onMouseEnter: (e: MouseEvent) => void; onMouseMove: (e: MouseEvent) => void; onMouseLeave: () => void }

/** Live state drawn over a face (Infrastructure). Missing entries — no data, drawn neutral. */
export interface FaceState {
  /** by bay number: state, a colour stripe (disk role), activity (IOPS — the blue LED blinks), rebuild % */
  bays?: Record<number, { h: Health; color?: string; title?: string; activity?: number; rebuild?: number | null }>
  /** ports by anchor: nic:1, sfp:25, bmc, usb:1, `${io label}:${port name}` */
  ports?: Record<string, boolean | PortLive>
  /** supplies, fans, I/O modules, the power button by their label (PSU 1, Fan 2, I/O A, power) */
  parts?: Record<string, { h: Health; title?: string; rpm?: number | null; value?: string }>
  /** the front LCD: two values, amber when warn */
  lcd?: { left: string; right: string; warn?: boolean }
  /** cards in slots by slot label (PCIe 2): name and their external SAS ports */
  slots?: Record<string, { name: string; ports: { name: string; h: Health | 'unknown' }[] }>
  /** 7-segment displays by I/O module label: an error code, or null — fine (two green bars) */
  codes?: Record<string, string | null | undefined>
  tips?: Record<string, ReactNode>
  hover?: HoverFn
}
const State = createContext<FaceState | null>(null)
const Units = createContext(1)
const Model = createContext<string | undefined>(undefined)
const FanCount = createContext(0)
const HasPower = createContext(false)
/** how wide the panel is, mm: a full 19-inch panel, or a part of it (a mini-PC taking a quarter of a shelf) */
const PanelW = createContext(482.6)
/** width / height of an element in real proportions (a 19-inch panel is 482.6 mm wide, 44.45 mm per unit) */
const realAspect = (e: FaceElement, units: number, panelMm = 482.6) => (e.w * panelMm) / (e.h * 44.45 * units)
const LED_H: Record<Health, string> = { ok: 'bg-emerald-400', warn: 'bg-amber-400', bad: 'bg-red-500 hw-led-fault', empty: 'bg-white/15' }

const BOX = 'absolute rounded-[0.06em] border border-hw-border'
const at = (e: FaceElement): CSSProperties => ({
  left: `${e.x}%`, top: `${e.y}%`, width: `${e.w}%`, height: `${e.h}%`,
  ...(e.rotate ? { transform: `rotate(${e.rotate}deg)`, transformOrigin: 'center' } : {}),
  // the captions of this one element, bigger or smaller than the panel's own (layout: font)
  ...(e.font && e.font !== 1 ? { ['--fs' as string]: String(e.font) } : {}),
})
/** a caption size: at most 8 px on the panel, times the element's own `font` when its layout asks for one */
const fs = (k: number): CSSProperties => ({ fontSize: `min(calc(var(--u) * ${k} * var(--fs, 1)), calc(8px * var(--fs, 1)))` })
/** a length in rack units: connectors keep their real size (one unit = 44.45 mm) on every device */
const U = (k: number) => `calc(var(--u) * ${k})`
/** a length in millimetres of the 19-inch panel: the same connector has the same pixel size on every device */
const MM = (mm: number) => `calc(var(--mm) * ${mm})`
/** a part fills the place the layout gives it — the box IS the part, so resizing the box resizes the connector */
const FILL: CSSProperties = { width: '100%', height: '100%' }
/** …but a connector keeps its own proportions inside that box: it grows with the box and never deforms.
 *  It also leaves a little room around itself, so ports do not touch each other or the edge of their plate. */
const PART = 84
const SHAPE = (w: number, h: number): CSSProperties => ({ width: `${PART}%`, aspectRatio: `${w} / ${h}`, maxWidth: `${PART}%`, maxHeight: `${PART}%` })
/** the same room for the parts drawn as a picture (D-sub, the display, the mains inlet) */
const SHAPE_SVG: CSSProperties = { width: `${PART}%`, height: `${PART}%` }
/** a part that must keep its shape in a box of any proportions — it fits the box along both sides, so a round
 *  socket in a low wide box stays round instead of being squashed into a pill. Its parent must be SIZED. */
const SHAPE_IN = (w: number, h: number): CSSProperties => ({
  width: `min(${PART}cqw, calc(${PART}cqh * ${(w / h).toFixed(4)}))`,
  aspectRatio: `${w} / ${h}`,
})
/** the box a shaped part sits in, centred */
const CENTER = 'flex items-center justify-center'
const box = (w: number, h: number): CSSProperties => ({ width: MM(w * 44.45), height: MM(h * 44.45), maxWidth: '100%', maxHeight: '100%' })
// real connector sizes in units: RJ-45 14×12 mm, SFP 14×9, USB-A 13×6, D-sub shell 31×12, mini-SAS HD 11×10, 8088 18×8, C14 24×20
const SZ = { rj45: [0.29, 0.245], sfp: [0.32, 0.2], usbA: [0.3, 0.13], usbB: [0.25, 0.23], dsub: [0.6, 0.26], sasHd: [0.26, 0.23], sas8088: [0.42, 0.18] } as const
const SIZED: CSSProperties = { containerType: 'size' }
/** the height an element has, in rack units, from its place on the panel */
const boxU = (e: FaceElement, units: number) => (e.h / 100) * units
/** true when the box is tall enough for the connector plus its caption (≈0.09 U); otherwise the caption is dropped
 *  so that it never climbs over the neighbouring parts or off the chassis */
const roomForCaption = (e: FaceElement, units: number, connectorH: number) => boxU(e, units) - connectorH >= 0.09
/** a place taller than it is wide holds the connector on its side (front-panel VGA of Dell 14G and later) */
const upright = (e: FaceElement, units: number, panelMm = 482.6) => boxU(e, units) * 44.45 > (e.w / 100) * panelMm
const DOTS: CSSProperties = { backgroundImage: 'radial-gradient(circle, rgb(var(--text-muted)) 0.6px, transparent 0.8px)', backgroundSize: '4px 4px' }
const GRILLE: CSSProperties = { backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1.1px, transparent 1.4px)', backgroundSize: '5px 5px' }

const blink = (rate: number | undefined): CSSProperties | undefined =>
  rate && rate >= 0.2 ? { animationDuration: `${Math.min(1.6, Math.max(0.09, 1.2 / Math.sqrt(rate))).toFixed(2)}s` } : undefined
const spin = (rpm: number): CSSProperties => ({ animationDuration: `${Math.min(4, Math.max(0.25, 3600 / Math.max(rpm, 1))).toFixed(2)}s` })

/** data-anchor and the tooltip of an element, if the live state has one */
function useLive(anchor: string) {
  const st = useContext(State)
  const tip = anchor ? st?.tips?.[anchor] : undefined
  const h = tip && st?.hover ? st.hover(tip) : undefined
  return { live: { 'data-anchor': anchor || undefined, ...(h ?? {}) } as Record<string, unknown>, hc: h ? 'cursor-default' : '' }
}
const portOf = (st: FaceState | null, key: string): PortLive | undefined => {
  const v = st?.ports?.[key]
  return v === undefined ? undefined : typeof v === 'boolean' ? { up: v } : v
}
/** port state → 'ok' | 'warn' | 'bad' | null (plain) */
const tone = (p: PortLive | undefined): Exclude<Health, 'empty'> | null => (!p ? null : p.up ? (p.warn ? 'warn' : 'ok') : p.lost ? 'bad' : null)
const BORDER = { ok: 'border-emerald-400', warn: 'border-amber-400', bad: 'border-red-400' } as const
const Glow = ({ t }: { t: Exclude<Health, 'empty'> | null }) => (t ? <span className={`hw-glow hw-glow-${t}`} /> : null)

/** the name of a part: sits just outside its box, above by default, and never shrinks it */
function Tag({ children, on, below }: { children: ReactNode; on?: boolean; below?: boolean }) {
  // a small gap between the name and its port, so the name reads as a label and not as part of the connector
  return <span data-cap className={`absolute left-1/2 -translate-x-1/2 ${below ? 'top-full' : 'bottom-full'} font-mono leading-none whitespace-nowrap pointer-events-none ${on ? 'text-text-primary' : 'text-text-primary/75'}`} style={{ ...fs(0.1), [below ? 'marginTop' : 'marginBottom']: U(0.035) }}>{children}</span>
}
/** which side this element's captions go on */
const capBelow = (e: FaceElement) => e.cap === 'bottom'

function Caption({ children, k = 0.13, className = '' }: { children: ReactNode; k?: number; className?: string }) {
  return <span className={`font-mono leading-none text-text-muted truncate max-w-full ${className}`} style={fs(k)}>{children}</span>
}

// ── drives ──
function Caddy({ n, vertical, size }: { n: number; vertical: boolean; size?: CSSProperties }) {
  const st = useContext(State)?.bays?.[n]
  const { live, hc } = useLive(`bay:${n}`)
  if (st?.h === 'empty') return (
    <span {...live} className={`${hc} min-w-0 min-h-0 rounded-[2px] border border-hw-edge-dim bg-hw-deep flex ${vertical ? 'items-end justify-center pb-[6%]' : 'items-center pl-[5%]'}`} style={{ ...size, backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 5px, rgba(255,255,255,0.025) 5px 6px)' }}>
      <Caption k={0.11}>{n}</Caption>
    </span>
  )
  const ring = st?.h === 'bad' ? 'border-red-400/70' : st?.h === 'warn' ? 'border-yellow-400/60' : 'border-hw-border'
  const busy = (st?.activity ?? 0) >= 0.2
  return (
    <span {...live} className={`${hc} relative min-w-0 min-h-0 rounded-[2px] border ${ring} bg-linear-to-b from-hw-edge-mid to-hw-slot-2 overflow-hidden flex ${vertical ? 'flex-col-reverse' : ''} ${hc ? 'hover:brightness-125 transition-[filter]' : ''}`} style={size}>
      <span className={`${vertical ? 'h-[22%] w-full flex-row justify-center' : 'w-[16%] max-w-[1.6em] h-full flex-col justify-center'} shrink-0 flex items-center gap-[0.12em] bg-hw-edge border-hw-border ${vertical ? 'border-t' : 'border-r'}`} style={fs(0.11)}>
        <span className={`h-[0.42em] w-[0.42em] rounded-full ${st ? LED_H[st.h] : 'bg-emerald-400'}`} />
        <span className={`h-[0.42em] w-[0.42em] rounded-full ${st ? (busy ? 'bg-sky-300 hw-led-activity' : 'bg-sky-300/20') : 'bg-sky-300/50'}`} style={busy ? blink(st?.activity) : undefined} />
      </span>
      <span className="shrink-0 self-stretch" style={{ width: U(0.03), background: st ? st.color ?? 'transparent' : 'rgb(52 211 153 / 0.85)' }} />
      <span className={`flex-1 min-w-0 min-h-0 flex ${vertical ? 'items-start justify-center pt-[8%]' : 'items-center pl-[4%]'}`}><Caption k={0.12}>{n}</Caption></span>
      <span className="absolute inset-0 opacity-30 pointer-events-none" style={{ ...DOTS, left: vertical ? 0 : '30%', bottom: vertical ? '30%' : 0 }} />
      {st?.rebuild != null && <>
        <span className="absolute left-0 top-0 h-[10%] bg-yellow-400/80" style={{ width: `${st.rebuild}%` }} />
        <span className="absolute right-[6%] top-1/2 -translate-y-1/2 font-mono text-yellow-300" style={fs(0.12)}>{st.rebuild}%</span>
      </>}
    </span>
  )
}

// A drive caddy has one size per form factor on every device (measured on the references): 2.5" as on the Dell
// R610 — 92 × 18.9 mm, 3.5" as on the Lenovo System x3650 M5 — 103.8 × 27.3 mm (standing: the same, turned).
// Which one a bay holds follows from its place: a cell whose short side is under 22 mm can only take a 2.5" drive.
const CADDY = { sff: [92, 18.9], lff: [103.8, 27.3] } as const
function Bays({ e }: { e: FaceElement }) {
  const count = e.count ?? 0, cols = Math.max(1, e.cols ?? count), rows = Math.max(1, e.rows ?? 1)
  const vertical = e.orientation === 'vertical'
  const first = e.first ?? 0
  const byColumn = e.order ? e.order === 'column' : vertical
  const units = useContext(Units), panelMm = useContext(PanelW)
  const cellW = ((e.w / 100) * panelMm - (cols - 1) * 3.1) / cols
  const cellH = ((e.h / 100) * units * 44.45 - (rows - 1) * 0.5) / rows
  const [long, short] = CADDY[(vertical ? cellW : cellH) < 22 ? 'sff' : 'lff']
  const size: CSSProperties = { width: MM(vertical ? short : long), height: MM(vertical ? long : short), maxWidth: '100%', maxHeight: '100%' }
  return (
    <div className="absolute grid" style={{ ...at(e), rowGap: '2px', columnGap: U(0.07), gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`, gridAutoFlow: byColumn ? 'column' : 'row' }}>
      {Array.from({ length: count }, (_, i) => <span key={i} className={`min-w-0 min-h-0 flex ${CENTER}`}><Caddy n={first + i} vertical={vertical} size={size} /></span>)}
    </div>
  )
}

// ── network ──
/** RJ-45 jack: number above, latch slot at the bottom (top when flipped), glow by state */
function Rj45({ label, anchor, mgmt, flip, fitIn, below }: { label?: string; anchor?: string; mgmt?: boolean; flip?: boolean; fitIn?: boolean; below?: boolean }) {
  const st = useContext(State)
  const p = anchor ? portOf(st, anchor) : undefined
  const { live, hc } = useLive(anchor ?? '')
  const t = tone(p)
  const busy = !!p?.up && (p.activity ?? 0) > 512
  const led = t === 'ok' ? (mgmt ? 'bg-pink-400' : 'bg-emerald-400') : t === 'warn' ? 'bg-amber-400' : t === 'bad' ? 'bg-red-500' : mgmt ? 'bg-pink-400/40' : 'bg-white/10'
  return (
    <span {...live} className={`${hc} relative ${CENTER} group`} style={{ ...fs(1), ...FILL }}>
      {label && <Tag on={!!p?.up} below={below}>{label}</Tag>}
      <span className={`relative block rounded-[3px] border ${t ? BORDER[t] : 'border-hw-port-up'} bg-hw-port ${hc ? 'group-hover:brightness-125' : ''}`} style={SHAPE(...SZ.rj45)}>
        <Glow t={t} />
        <span className={`absolute inset-x-[18%] ${flip ? 'top-0 rounded-b-[1px]' : 'bottom-0 rounded-t-[1px]'} h-[32%] bg-hw-slot`} />
        <span className={`absolute ${flip ? 'bottom-[10%]' : 'top-[10%]'} left-[10%] h-[18%] w-[18%] rounded-full ${led} ${busy ? 'hw-led-activity' : ''}`} style={busy ? blink((p?.activity ?? 0) / 20000) : undefined} />
      </span>
    </span>
  )
}

function Ports({ e }: { e: FaceElement }) {
  const n = Math.max(1, e.count ?? 1)
  const rows = Math.max(1, e.rows ?? 1)
  const per = Math.ceil(n / rows)
  const first = e.first ?? 1
  const col = e.orientation === 'vertical'
  return (
    <div className="absolute grid gap-x-[3%] gap-y-[2%] items-end" style={{ ...at(e), gridTemplateColumns: `repeat(${col ? rows : per}, minmax(0,1fr))`, gridTemplateRows: `repeat(${col ? per : rows}, minmax(0,1fr))`, gridAutoFlow: col ? 'column' : rows > 1 ? 'column' : 'row' }}>
      {Array.from({ length: n }, (_, i) => {
        const k = first + i
        const name = e.names?.[i] ?? (n > 1 || e.label ? `${e.label ?? ''}${n > 1 ? k : ''}` : undefined)
        return e.type === 'sfp' ? <Sfp key={i} label={name ?? `${k}`} anchor={`sfp:${k}`} below={capBelow(e)} /> : <Rj45 key={i} label={name} anchor={`nic:${k}`} flip={e.variant === 'flip' && rows > 1 && i % rows === 1} fitIn below={capBelow(e)} />
      })}
    </div>
  )
}

function Sfp({ label, anchor, below }: { label?: string; anchor: string; below?: boolean }) {
  const p = portOf(useContext(State), anchor)
  const { live, hc } = useLive(anchor)
  const t = tone(p)
  return (
    <span {...live} className={`${hc} relative ${CENTER}`} style={{ ...fs(1), ...FILL }}>
      {label && <Tag on={!!p?.up} below={below}>{label}</Tag>}
      <span className={`relative block rounded-[2px] border-2 bg-black ${t ? BORDER[t] : 'border-zinc-500/70'}`} style={SHAPE(...SZ.sfp)}><Glow t={t} /></span>
    </span>
  )
}

/** a single port standing apart (iDRAC, iLO, Mgmt, Console): its name neatly above */
function Mgmt({ e, anchor }: { e: FaceElement; anchor: string }) {
  return <div className="absolute" style={at(e)}><Rj45 label={e.label ?? e.type.toUpperCase()} anchor={anchor} mgmt={e.type !== 'console'} below={capBelow(e)} /></div>
}

// ── service connectors ──
/** a D-sub shell: VGA (15 pins, blue) or COM (9 pins, emerald with thin gold pins), no backplate */
function DSub({ kind, upright }: { kind: 'vga' | 'com'; upright?: boolean }) {
  const vga = kind === 'vga'
  // DE-15 (VGA) has three rows of five contacts, DE-9 (COM) two rows of five and four
  const rows = vga ? [5, 5, 5] : [5, 4]
  const pins = rows.flatMap((n, r) => Array.from({ length: n }, (_, i) => ({
    x: 36 + (i + (5 - n) / 2) * 12, y: (vga ? 17 : 19) + r * (vga ? 6 : 9),
  })))
  // standing on its side (front panels of Dell 14G and later): turned inside the drawing, so it still fits its box
  return (
    <svg viewBox={upright ? '0 0 46 120' : '0 0 120 46'} className="block" style={SHAPE_SVG} aria-hidden>
      <g transform={upright ? 'translate(46,0) rotate(90)' : undefined}>
        <rect x="2" y="2" width="116" height="42" rx="9" fill="#27272a" stroke="#52525b" strokeWidth="1.5" />
        <circle cx="10" cy="23" r="5.2" fill="#18181b" stroke="#71717a" strokeWidth="1.5" />
        <circle cx="110" cy="23" r="5.2" fill="#18181b" stroke="#71717a" strokeWidth="1.5" />
        <path d="M31 7 H89 Q99 7 97.4 15.5 L93.6 32 Q92.2 39 85 39 H35 Q27.8 39 26.4 32 L22.6 15.5 Q21 7 31 7 Z" fill={vga ? '#2563eb' : '#10a58f'} stroke={vga ? '#93c5fd' : '#6ee7b7'} strokeOpacity="0.45" strokeWidth="1.2" />
        {pins.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={1.7} fill={vga ? '#0b0b0b' : '#e0b43c'} />)}
      </g>
    </svg>
  )
}
function Labelled({ e, anchor, connectorH = SZ.dsub[1], children }: { e: FaceElement; anchor: string; connectorH?: number; children: ReactNode }) {
  const { live, hc } = useLive(anchor)
  const units = useContext(Units)
  const named = roomForCaption(e, units, upright(e, units, useContext(PanelW)) ? SZ.dsub[0] : connectorH)
  return (
    <div {...live} className={`${hc} absolute ${CENTER}`} style={{ ...at(e), ...fs(1) }}>
      {named && <Tag below={capBelow(e)}>{e.label ?? e.type.toUpperCase()}</Tag>}
      {children}
    </div>
  )
}

/** USB socket: A (tongue), B (square with chamfers), mini / micro (small trapezoid), C (pill); amber when cabled */
/** USB socket: A (tongue; `turned` stands it upright), B (square with chamfers), mini / micro (small trapezoid), C (pill);
 *  amber when cabled. `sz` overrides the real size (a group fits its sockets into its place) */
function UsbSocket({ n, kind = 'a', turned, sz }: { n: number | string; kind?: string; turned?: boolean; sz?: CSSProperties }) {
  const anchor = typeof n === 'number' ? `usb:${n}` : n
  const p = portOf(useContext(State), anchor)
  const { live, hc } = useLive(anchor)
  const on = !!p?.up
  const edge = on ? 'border-amber-400/90 bg-amber-400/15' : 'border-sky-300/50 bg-black'
  const fill = on ? 'bg-amber-300/80' : 'bg-hw-edge-dim'
  if (kind === 'b') return (
    <span {...live} className={`${hc} relative block shrink-0 border-2 rounded-[2px] ${edge}`} style={{ ...SHAPE(...SZ.usbB), ...(sz ?? {}), clipPath: 'polygon(20% 0, 80% 0, 100% 20%, 100% 100%, 0 100%, 0 20%)' }}>
      <span className={`absolute inset-[28%] rounded-[1px] ${fill}`} />
    </span>
  )
  if (kind === 'mini' || kind === 'micro') return (
    <span {...live} className={`${hc} block shrink-0 border ${edge}`} style={{ ...SHAPE(kind === 'micro' ? 0.2 : 0.17, kind === 'micro' ? 0.06 : 0.08), ...(sz ?? {}), clipPath: 'polygon(0 0, 100% 0, 86% 100%, 14% 100%)' }} />
  )
  if (kind === 'c') return <span {...live} className={`${hc} block rounded-full border ${edge}`} style={{ ...SHAPE(0.21, 0.08), ...(sz ?? {}) }} />
  // type A is the one size everywhere: 13 × 6 mm (upright: 6 × 13), never stretched to fill its group's box
  const usbA: CSSProperties = turned
    ? { width: MM(5.8), height: MM(13), maxWidth: '100%', maxHeight: '100%' }
    : { width: MM(13), height: MM(5.8), maxWidth: '100%', maxHeight: '100%' }
  return (
    <span {...live} className={`${hc} block shrink-0 rounded-[2px] border ${CENTER} ${edge}`} style={usbA}>
      <span className={`${turned ? 'w-[34%] h-[66%]' : 'h-[34%] w-[66%]'} rounded-[1px] ${fill}`} />
    </span>
  )
}

/** a USB group: "USB" above; `orientation: "vertical"` — sockets one above the other (HPE, Dell rear pairs),
 *  otherwise side by side; `variant` a|b|mini|micro|c, "a90" — type A sockets standing upright */
function Usb({ e }: { e: FaceElement }) {
  const n = Math.max(1, e.count ?? 1)
  const stacked = e.orientation === 'vertical'
  const turned = e.variant === 'a90'
  const kind = turned ? 'a' : e.variant
  const first = e.first ?? 1
  // each socket takes an equal share of the place; the group's own box decides how big they are
  // B / mini / micro / C share the group's place; type A keeps its real size (UsbSocket)
  const sz: CSSProperties | undefined = kind === 'a' || kind === undefined ? undefined : stacked
    ? { flex: '1 1 0', width: '100%', minHeight: 0 }
    : { flex: '1 1 0', height: '100%', minWidth: 0 }
  return (
    <div className="absolute" style={{ ...at(e), ...fs(1) }}>
      {e.label && <Tag below={capBelow(e)}>{e.label}</Tag>}
      <span className={`flex ${stacked ? 'flex-col' : 'flex-row'} items-center justify-center w-full h-full`} style={{ gap: U(0.05) }}>
        {Array.from({ length: n }, (_, i) => <UsbSocket key={i} n={first + i} kind={kind} turned={turned} sz={sz} />)}
      </span>
    </div>
  )
}

// ── storage connectors ──
/** mini-SAS: HD (SFF-8644, square-ish) or 8088 (wide) — with its caption above; amber when cabled, red when lost */
function SasPort({ name, anchor, kind = 'hd', below }: { name?: string; anchor?: string; kind?: string; below?: boolean }) {
  const st = useContext(State)
  const p = anchor ? portOf(st, anchor) : undefined
  const { live, hc } = useLive(anchor ?? '')
  const t = tone(p)
  const border = !p ? 'border-zinc-300/50' : p.up ? (p.warn ? 'border-amber-400' : 'border-amber-400/90') : p.lost ? 'border-red-400' : 'border-zinc-600'
  const hd = kind !== '8088'
  return (
    <span {...live} className={`${hc} relative ${CENTER} w-full h-full`} style={fs(1)}>
      {name && <Tag on={!!p?.up} below={below}>{name}</Tag>}
      <span className={`relative block rounded-[3px] border-2 bg-black ${CENTER} ${border}`} style={hd ? SHAPE(...SZ.sasHd) : SHAPE(...SZ.sas8088)}>
        {t === 'ok' || t === 'bad' ? <Glow t={t === 'ok' ? 'warn' : 'bad'} /> : null}
        {hd
          ? <span className="w-[66%] h-[62%] grid grid-rows-2 gap-[12%]"><span className="rounded-[1px] border border-zinc-400/50 bg-zinc-800" /><span className="rounded-[1px] border border-zinc-400/50 bg-zinc-800" /></span>
          : <span className="w-[72%] h-[40%] rounded-[1px] border border-zinc-400/40 bg-zinc-800" />}
      </span>
    </span>
  )
}

/** SCSI VHDCI / HD68: a silver trapezoid with a fine pin row and screw posts — never mistaken for mini-SAS */
function ScsiPort({ name, anchor }: { name?: string; anchor?: string }) {
  const st = useContext(State)
  const p = anchor ? portOf(st, anchor) : undefined
  const { live, hc } = useLive(anchor ?? '')
  const t = tone(p)
  return (
    <span {...live} className={`${hc} flex flex-col items-center gap-[0.12em] min-w-0`}>
      {name && <Caption k={0.1}>{name}</Caption>}
      <svg viewBox="0 0 120 34" className="block w-[2.8em] h-auto" style={fs(0.3)} aria-hidden>
        <circle cx="7" cy="17" r="5" fill="#71717a" stroke="#d4d4d8" strokeWidth="1" />
        <circle cx="113" cy="17" r="5" fill="#71717a" stroke="#d4d4d8" strokeWidth="1" />
        <path d="M16 5 H104 L98 29 H22 Z" fill="#3f3f46" stroke={t === 'ok' ? '#34d399' : t === 'bad' ? '#f87171' : '#a1a1aa'} strokeWidth="2" />
        {Array.from({ length: 17 }, (_, i) => <rect key={i} x={26 + i * 4} y="13" width="1.6" height="8" fill="#d4d4d8" />)}
      </svg>
    </span>
  )
}

/** two-digit 7-segment display: an error code (red), or two green bars when there is nothing to report */
const SEG: Record<string, string> = { '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc', '5': 'afgcd', '6': 'afgedc', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg', A: 'abcefg', b: 'fgcde', C: 'afed', d: 'bcdeg', E: 'afged', F: 'afge', '-': 'g' }
const SEG_PATH: Record<string, string> = { a: 'M3 1h10', b: 'M14 2v9', c: 'M14 13v9', d: 'M3 23h10', e: 'M2 13v9', f: 'M2 2v9', g: 'M3 12h10' }
function Display({ code }: { code: string | null | undefined }) {
  const ok = code === null
  const chars = ok ? ['-', '-'] : (code ?? '88').slice(-2).padStart(2, ' ').split('')
  const on = ok ? '#34d399' : code === undefined ? 'rgb(255 255 255 / 0.12)' : '#f87171'
  return (
    <svg viewBox="0 0 38 26" className="block rounded-[2px] bg-black border border-hw-border" style={SHAPE_SVG} aria-hidden>
      {chars.map((c, i) => (
        <g key={i} transform={`translate(${2 + i * 18} 1)`}>
          {Object.entries(SEG_PATH).map(([s, d]) => <path key={s} d={d} stroke={(SEG[c] ?? '').includes(s) ? on : 'rgb(255 255 255 / 0.06)'} strokeWidth="2.2" strokeLinecap="round" />)}
        </g>
      ))}
    </svg>
  )
}

/** a shelf I/O module (1 = A, 2 = B): status, name and its ports in template order — Mfg/USB, MGMT, SFP, SAS/SCSI, DISP (7-segment) */
/** a shelf I/O module (1 = A, 2 = B): status light, its name, then its ports in the order the drawing shows them.
 *  Every port gets a cell of its own real width and the full height of the port row, so the parts never fight
 *  each other for room: a wide SAS port stays wide, a small USB-B stays small, the display keeps its proportions. */
const PORT_W: Record<string, number> = { usb: 0.23, rj45: 0.3, sfp: 0.32, sasHd: 0.28, sas8088: 0.45, dsub: 0.6, display: 0.5 }

function Io({ e }: { e: FaceElement }) {
  const st = useContext(State)
  const label = e.label ?? 'I/O'
  const part = st?.parts?.[label]
  const { live, hc } = useLive(`io:${label}`)
  const names = e.names?.length ? e.names : Array.from({ length: e.count ?? 2 }, (_, i) => `P${i + 1}`)
  // a module standing upright (blade enclosures): name on top, its ports in a column
  const tall = realAspect(e, useContext(Units), useContext(PanelW)) < 1
  /** one port in its own cell: the cell sets the width, the part fills it keeping its shape */
  const cell = (key: string, w: number, caption: string | null, node: ReactNode) => (
    <span key={key} className="relative flex items-center justify-center h-full" style={{ width: U(w) }}>
      {caption && <Tag below={capBelow(e)}>{caption}</Tag>}
      {node}
    </span>
  )
  return (
    <div {...live} className={`${BOX} ${hc} bg-hw-panel flex ${tall ? 'flex-col items-center gap-[0.12em] py-[0.08em]' : 'items-center gap-[3%] pl-[2%] pr-[0.5em]'} overflow-hidden ${part?.h === 'bad' ? 'border-red-500/70' : ''} ${hc ? 'hover:border-accent/60 transition-colors' : ''}`} style={at(e)}>
      <span className={`h-[0.5em] w-[0.5em] rounded-full ${part ? LED_H[part.h] : 'bg-accent'} shrink-0`} style={fs(0.13)} />
      <Caption k={tall ? 0.1 : 0.13} className="text-text-primary shrink-0">{label}</Caption>
      <span className={tall ? 'grid grid-cols-1 justify-items-center items-stretch' : 'ml-auto flex items-stretch h-[60%] self-center'} style={{ ...fs(1), gap: U(0.12) }}>
        {names.map((n, i) => {
          const key = `${label}:${n}`
          if (/^(disp|88)$/i.test(n)) return cell(key, PORT_W.display, null, <Display code={st ? st.codes?.[label] : undefined} />)
          if (/^(mini|micro)/i.test(n)) return cell(key, PORT_W.usb, 'USB', <UsbSocket n={key} kind={/^micro/i.test(n) ? 'micro' : 'mini'} />)
          if (/^usb-a$/i.test(n)) return cell(key, PORT_W.usb, 'USB', <UsbSocket n={key} kind="a" />)
          if (/^(mfg|usb|usb-b)$/i.test(n)) return cell(key, PORT_W.usb, n, <UsbSocket n={key} kind="b" />)
          if (/^(com|serial)$/i.test(n)) return cell(key, PORT_W.dsub, n, <DSub kind="com" />)
          if (/^vga$/i.test(n)) return cell(key, PORT_W.dsub, n, <DSub kind="vga" />)
          if (/^(mgmt|emm|eth|acp|gb|lan|net|console|\d+x?$)/i.test(n)) return cell(key, PORT_W.rj45, null, <Rj45 label={n} anchor={key} mgmt />)
          if (/^sfp/i.test(n)) return cell(key, PORT_W.sfp, null, <Sfp label={n} anchor={key} />)
          if (/^(scsi|vhdci)/i.test(n) || e.variant === 'scsi') return cell(key, PORT_W.sas8088, null, <ScsiPort name={n} anchor={key} />)
          return cell(key, e.variant === '8088' ? PORT_W.sas8088 : PORT_W.sasHd, null, <SasPort name={n} anchor={key} kind={e.variant} below={capBelow(e)} />)
        })}
      </span>
    </div>
  )
}

// ── power and cooling ──
/** C14 inlet at its real size: the keyed side has two cut corners, the flat side faces `flat` (as on the unit —
 *  Dell flat on top, HPE standing upright with the flat side left); green rim when the supply is fed */
type Flat = 'top' | 'bottom' | 'left' | 'right'
const ROT: Record<Flat, number> = { top: 0, right: 90, bottom: 180, left: 270 }
const Inlet = ({ fed, flat = 'top' }: { fed?: boolean; flat?: Flat }) => {
  const side = flat === 'left' || flat === 'right'
  const stroke = fed === undefined ? 'rgb(var(--hw-border))' : fed ? '#34d399' : '#f87171'
  return (
    <svg viewBox={side ? '-23 -27 46 54' : '-27 -23 54 46'} className="block shrink-0" style={SHAPE_SVG} aria-hidden>
      <g transform={`rotate(${ROT[flat]})`}>
          <path d="M-24 -20 H24 V10 L14 20 H-14 L-24 10 Z" fill="rgb(0 0 0 / 0.85)" stroke={stroke} strokeWidth="3" strokeLinejoin="round" />
          {/* live and neutral at the flat side, earth set towards the cut corners — as on the real C14 */}
          <rect x="-13" y="-12" width="4" height="12" rx="1" fill="rgb(var(--hw-border))" />
          <rect x="-2" y="-2" width="4" height="12" rx="1" fill="rgb(var(--hw-border))" />
          <rect x="9" y="-12" width="4" height="12" rx="1" fill="rgb(var(--hw-border))" />
      </g>
    </svg>
  )
}

function Psu({ e }: { e: FaceElement }) {
  const t = useTranslations('infrastructure.hw')
  const raw = e.label ?? 'PSU'
  const part = useContext(State)?.parts?.[raw]
  const { live, hc } = useLive(`psu:${raw}`)
  const n = raw.match(/(\d+)$/)?.[1]
  const name = n ? t('psuN', { n }) : raw
  const tall = realAspect(e, useContext(Units), useContext(PanelW)) < 1.1
  return (
    <div {...live} className={`${BOX} ${hc} bg-hw-panel flex flex-col gap-[0.1em] overflow-hidden ${part?.h === 'bad' ? 'border-red-500/80' : ''} ${hc ? 'hover:border-accent/60 transition-colors' : ''}`} style={{ ...at(e), ...fs(1), padding: U(0.09) }}>
      <span className="flex items-center gap-[0.05em] min-w-0 whitespace-nowrap shrink-0 px-[0.35em] pt-[0.2em]" style={fs(0.13)}>
        <span className={`h-[0.5em] w-[0.5em] rounded-full shrink-0 ${part ? LED_H[part.h] : 'bg-emerald-400/70'}`} />
        <span className="text-text-primary truncate leading-none ml-[0.3em]">{name}</span>
        {part?.value && <span className={`ml-auto pl-[0.4em] font-mono font-medium leading-none ${part.h === 'bad' ? 'text-red-400' : part.h === 'warn' ? 'text-yellow-400' : 'text-accent'}`}>{part.value}</span>}
      </span>
      <span className={`flex ${tall ? 'flex-col' : `flex-row${e.side === 'right' ? '' : '-reverse'}`} items-center justify-around gap-0 flex-1 min-h-0`}>
        <span className={`shrink-0 rounded-full border border-hw-border flex ${CENTER}`} style={{ ...GRILLE, aspectRatio: '1', ...(tall ? { width: '76%', maxHeight: '46%' } : { height: '88%', maxWidth: '45%' }) }}><Fan className="w-[62%] h-[62%] text-text-muted/70" strokeWidth={1.5} /></span>
        <span className="flex-1 min-w-0 min-h-0 self-stretch flex items-center justify-center" style={SIZED}><Inlet fed={part ? part.h !== 'bad' : undefined} flat={(e.variant?.replace('flat-', '') as Flat) || (e.orientation === 'vertical' ? 'left' : 'top')} /></span>
      </span>
    </div>
  )
}

/** one fan cell: a dotted grille with the fan icon, its name and speed under it */
function FanCell({ label, single }: { label?: string; single: boolean }) {
  const t = useTranslations('infrastructure.hw')
  const parts = useContext(State)?.parts
  const part = label ? parts?.[label] : undefined
  const { live, hc } = useLive(`fan:${label ?? ''}`)
  const n = label?.match(/(\d+)$/)?.[1]
  const name = single ? t('fanOne') : n ? t('fan', { n }) : label ?? t('fanOne')
  const color = part?.h === 'bad' ? 'text-red-400' : part?.rpm ? 'text-accent/80' : 'text-text-muted'
  return (
    <div {...live} className={`${hc} relative flex-1 min-w-0 min-h-0 rounded-[0.06em] border border-hw-border bg-hw-panel flex flex-col items-center justify-center gap-[4%] p-[4%] overflow-hidden ${part?.h === 'bad' ? 'border-red-500/80' : ''} ${hc ? 'hover:border-accent/60 transition-colors' : ''}`}>
      <span className="flex-1 min-h-0 max-w-full aspect-square rounded-[3px] border border-hw-edge flex items-center justify-center" style={GRILLE}>
        <Fan className={`w-[55%] h-[55%] ${color} ${part?.rpm ? 'hw-fan' : ''}`} style={part?.rpm ? spin(part.rpm) : undefined} />
      </span>
      <span className="flex flex-col items-center gap-[0.15em] max-w-full text-center shrink-0">
        <Caption k={0.1} className="text-text-primary">{name}</Caption>
        {part?.value && <Caption k={0.095} className={part.h === 'bad' ? 'text-red-400' : ''}>{part.value}</Caption>}
      </span>
    </div>
  )
}
/** a fan element: one cell per fan module (`fans` > 1 — a column or row of separate cells, numbered on from the label) */
function FanBox({ e }: { e: FaceElement }) {
  const total = useContext(FanCount)
  const n = Math.max(1, e.fans ?? 1)
  const base = Number(e.label?.match(/(\d+)$/)?.[1] ?? 1)
  const stem = e.label?.replace(/\s*\d+$/, '') || 'Fan'
  const wide = realAspect(e, useContext(Units), useContext(PanelW)) > 1
  if (n === 1) return <div className="absolute flex" style={at(e)}><FanCell label={e.label} single={total <= 1} /></div>
  return (
    <div className={`absolute flex ${wide ? 'flex-row' : 'flex-col'} gap-[2px]`} style={at(e)}>
      {Array.from({ length: n }, (_, i) => <FanCell key={i} label={`${stem} ${base + i}`} single={false} />)}
    </div>
  )
}

// ── front panel ──
function Panel({ e }: { e: FaceElement }) {
  const st = useContext(State)
  const model = useContext(Model)
  const units = useContext(Units)
  const lcd = st?.lcd
  const { live, hc } = useLive('panel')
  const hasPower = useContext(HasPower)
  const panelMm = useContext(PanelW)
  if (!e.lcd) {
    // a control panel without a display: the power button and the health light (green — on, red — fault)
    const power = st?.parts?.power
    const tall = realAspect(e, units, panelMm) < 1
    return (
      <div {...live} className={`${BOX} ${hc} bg-hw-panel flex ${tall ? 'flex-col' : 'flex-row'} items-center justify-center gap-[0.12em]`} style={{ ...at(e), ...fs(1) }}>
        {!hasPower && <Power className={`shrink-0 ${power?.h === 'bad' ? 'text-text-muted' : 'text-emerald-400'}`} strokeWidth={2.4} style={{ width: MM(7), height: MM(7), maxWidth: '58%', maxHeight: '58%' }} />}
        <span className={`shrink-0 rounded-full ${power ? LED_H[power.h] : 'bg-emerald-400/80'}`} style={{ aspectRatio: '1', ...(tall ? { width: '22%', maxHeight: '22%' } : { height: '22%', maxWidth: '22%' }) }} />
      </div>
    )
  }
  return (
    <div {...live} className={`${hc} absolute flex flex-col items-stretch justify-center gap-[0.12em]`} style={at(e)}>
      <span className={`flex-1 min-h-0 w-full rounded-[2px] border px-[4%] flex items-center justify-between font-mono leading-none ${lcd?.warn ? 'bg-hw-lcd-warn-bg border-hw-lcd-warn-border text-hw-lcd-warn-text' : 'bg-hw-lcd-bg border-hw-lcd-border text-hw-lcd-text'}`} style={{ ...fs(0.2), textShadow: '0 0 6px currentColor' }}>
        <span>{lcd?.left ?? ''}</span><span>{lcd?.right ?? ''}</span>
      </span>
      {model && (e.h / 100) * units >= 0.3 && <Caption k={0.1} className="text-center shrink-0">{model}</Caption>}
    </div>
  )
}

function Button({ e }: { e: FaceElement }) {
  const key = e.label ?? 'button'
  const part = useContext(State)?.parts?.[key]
  const { live, hc } = useLive(`button:${key}`)
  if (/power|pwr/i.test(key)) {
    const c = part?.h === 'bad' ? 'text-text-muted' : 'text-emerald-400'
    return <div {...live} className={`${hc} absolute flex items-center justify-center`} style={at(e)}><Power className={c} strokeWidth={2.4} style={{ width: MM(7), height: MM(7), maxWidth: '100%', maxHeight: '100%' }} /></div>
  }
  return <div {...live} className={`${hc} absolute flex items-center justify-center`} style={{ ...at(e), ...SIZED }}><span className="rounded-full border border-sky-300/60 bg-sky-500/20" style={SHAPE_IN(1, 1)} /></div>
}

function Optical({ e }: { e: FaceElement }) {
  const { live, hc } = useLive('optical')
  return (
    <div {...live} className={`${hc} absolute flex items-center`} style={at(e)}>
      <span className="w-full h-[78%] rounded-[3px] border border-hw-edge bg-hw-deep flex items-center gap-[3%] px-[2%]">
        <Disc3 className="h-[70%] w-auto text-text-muted shrink-0" />
        <span className="flex-1 h-[16%] rounded-full bg-black/80" />
      </span>
    </div>
  )
}

/** expansion slot: one standard thickness everywhere; full-height cards are a fixed length, low-profile / slim shorter */
/** expansion slot as on the drawing: a dark bracket over its whole place with the slot name on the left and the
 *  vertical vent ribs; an installed card shows its name and its external ports instead */
// An expansion slot opening comes in two lengths only — full height or slim (low profile) — and one thickness.
// Which one follows from the place the layout gives it: under 90 mm long can only be the slim one.
const SLOT = { full: 100, slim: 64, thick: 14 } as const
function Slot({ e }: { e: FaceElement }) {
  const label = e.label ?? 'PCIe'
  const card = useContext(State)?.slots?.[label]
  const { live, hc } = useLive(`slot:${label}`)
  const units = useContext(Units), panelMm = useContext(PanelW)
  const wMm = (e.w / 100) * panelMm, hMm = (e.h / 100) * units * 44.45
  const standing = hMm > wMm
  const len = /low|slim|half/i.test(e.variant ?? '') || (standing ? hMm : wMm) < 85 ? SLOT.slim : SLOT.full
  const ribs = `repeating-linear-gradient(${standing ? 0 : 90}deg, rgb(var(--hw-border) / 0.55) 0 1px, transparent 1px 6px)`
  const size: CSSProperties = standing
    ? { left: `${e.x + e.w / 2}%`, top: `${e.y}%`, width: MM(SLOT.thick), height: `min(${MM(len)}, ${e.h}%)`, transform: 'translateX(-50%)' }
    : { left: `${e.x}%`, top: `${e.y + e.h / 2}%`, width: `min(${MM(len)}, ${e.w}%)`, height: MM(SLOT.thick), transform: 'translateY(-50%)' }
  return (
    <div {...live} className={`${hc} absolute rounded-[3px] border ${card ? 'border-hw-border bg-hw-panel' : 'border-hw-edge-dim bg-hw-deep'} flex ${standing ? 'flex-col' : ''} items-center gap-[0.12em] px-[0.1em] overflow-hidden`} style={{ ...size, ...fs(1) }}>
      <Caption k={0.1} className="shrink-0 text-text-muted">{card ? `${label} · ${card.name}` : label}</Caption>
      {card?.ports.length
        ? <span className="ml-auto flex items-center gap-[0.08em]" style={fs(0.11)}>{card.ports.map((p) => <CardPort key={p.name} name={p.name} h={p.h} />)}</span>
        : <span className="flex-1 self-stretch my-[0.05em]" style={{ backgroundImage: ribs }} />}
    </div>
  )
}
const CARD_TONE: Record<Health | 'unknown', string> = { ok: 'border-amber-400/70 text-amber-200', warn: 'border-yellow-400/80 text-yellow-300', bad: 'border-red-400 text-red-300 hw-led-fault', empty: 'border-hw-edge text-text-muted', unknown: 'border-hw-edge text-text-muted' }
function CardPort({ name, h }: { name: string; h: Health | 'unknown' }) {
  const { live, hc } = useLive(`sas:${name}`)
  return <span {...live} className={`${hc} px-[0.6em] py-[0.15em] rounded-[2px] border bg-black/50 font-mono leading-none ${CARD_TONE[h]}`}>{name}</span>
}

const Rocker = () => (
  <span className="rounded-[2px] border border-hw-border bg-black/80 flex flex-col items-center justify-center gap-[8%] p-[8%]" style={SHAPE_IN(0.75, 1)}>
    <span className="h-[34%] w-full rounded-[1px] bg-white/15" /><span className="h-[34%] w-full rounded-[1px] bg-black border border-white/10" />
  </span>
)

function Element({ e }: { e: FaceElement }) {
  const panelMm = useContext(PanelW)
  const up = upright(e, useContext(Units), panelMm)
  // a part may be replaced by a picture of your own, and may carry a caption of your own
  if (e.image) return (
    <div className="absolute" style={at(e)}>
      {e.title && <Tag below={capBelow(e)}>{e.title}</Tag>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/api/templates/img/${e.image}`} alt="" className="block w-full h-full object-fill select-none pointer-events-none" />
    </div>
  )
  switch (e.type) {
    case 'bays': return <Bays e={e} />
    case 'psu': return <Psu e={e} />
    case 'power': return e.variant === 'dc'
      ? <div className="absolute flex flex-col items-center justify-center" style={at(e)}>
          {e.label && <Caption k={0.1}>{e.label}</Caption>}
          <span className="w-full flex-1 min-h-0 flex items-center justify-center" style={SIZED}>
            {/* a DC barrel jack is about 8 mm across on every box that has one */}
            <span className="rounded-full border-2 border-hw-border bg-black/80 flex items-center justify-center shrink-0" style={{ width: MM(8), height: MM(8), maxWidth: '100%', maxHeight: '100%' }}><span className="rounded-full bg-hw-border" style={{ width: '34%', aspectRatio: '1' }} /></span>
          </span>
        </div>
      : <div className="absolute flex flex-col items-center justify-center gap-[0.12em]" style={at(e)}>{e.label && <Caption k={0.1}>{e.label}</Caption>}<span className="w-full flex-1 min-h-0 flex items-center justify-center" style={SIZED}><Inlet flat={(e.variant?.replace('flat-', '') as Flat) || 'top'} /></span></div>
    case 'nic': case 'sfp': return <Ports e={e} />
    case 'bmc': return <Mgmt e={e} anchor="bmc" />
    case 'mgmt': return <Mgmt e={e} anchor="mgmt" />
    case 'console': return <Mgmt e={e} anchor="console" />
    case 'usb': return <Usb e={e} />
    case 'vga': return <Labelled e={e} anchor="vga"><DSub kind="vga" upright={up} /></Labelled>
    case 'serial': return <Labelled e={{ ...e, label: e.label ?? 'COM' }} anchor="serial"><DSub kind="com" upright={up} /></Labelled>
    case 'slot': return <Slot e={e} />
    case 'fan': return <FanBox e={e} />
    case 'sas': case 'scsi': {
      const names = e.names?.length ? e.names : Array.from({ length: e.count ?? 1 }, (_, i) => `${i + 1}`)
      return <div className="absolute flex items-end justify-center gap-[6%]" style={at(e)}>{names.map((n, i) => e.type === 'scsi' ? <ScsiPort key={i} name={n} anchor={`scsi:${n}`} /> : <SasPort key={i} name={n} anchor={`sas:${n}`} kind={e.variant} below={capBelow(e)} />)}</div>
    }
    case 'tile': return <div className={`${BOX} bg-hw-panel`} style={at(e)} />
    case 'ps2': {
      const names = e.names?.length ? e.names : Array.from({ length: e.count ?? 2 }, (_, i) => (i ? 'MS' : 'KB'))
      return (
        <div className={`absolute flex ${realAspect(e, 1, panelMm) < 1 ? 'flex-col' : 'flex-row'} items-center justify-center gap-[0.2em]`} style={{ ...at(e), ...fs(0.34) }}>
          {names.map((n, i) => (
            <span key={i} className="flex flex-col items-center justify-end gap-[0.1em] flex-1 min-w-0 min-h-0">
              <Caption k={0.1}>{n}</Caption>
              <span className={`block rounded-full border-2 bg-black ${/^ms|mouse/i.test(n) ? 'border-emerald-500/70' : 'border-violet-500/70'}`} style={SHAPE(1, 1)} />
            </span>
          ))}
        </div>
      )
    }
    case 'esata': {
      const n = Math.max(1, e.count ?? 1)
      return (
        <div className="absolute flex items-end justify-center gap-[6%]" style={at(e)}>
          {Array.from({ length: n }, (_, i) => (
            <span key={i} className="flex flex-col items-center justify-end gap-[0.12em] flex-1 min-w-0 min-h-0">
              <Caption k={0.1}>{e.label ?? 'eSATA'}{n > 1 ? ` ${i + 1}` : ''}</Caption>
              <span className="block border border-zinc-400/60 bg-black" style={{ ...SHAPE(2.6, 1), clipPath: 'polygon(0 0, 100% 0, 100% 100%, 12% 100%, 0 70%)' }} />
            </span>
          ))}
        </div>
      )
    }
    case 'display': return <div className={`absolute ${CENTER}`} style={at(e)}>{e.label && <Tag below={capBelow(e)}>{e.label}</Tag>}<Display code={undefined} /></div>
    case 'plate':
      return (
        <div className={`${BOX} bg-hw-deep border-hw-edge-dim flex flex-col items-center justify-center gap-[6%] text-center overflow-hidden px-[2%]`} style={at(e)}>
          <span className="text-text-primary leading-none truncate max-w-full" style={fs(0.22)}>{e.label}</span>
          {e.names?.[0] && <span className="text-text-muted leading-none truncate max-w-full" style={fs(0.16)}>{e.names[0]}</span>}
        </div>
      )
    case 'switch': return <div className="absolute flex items-center justify-center" style={{ ...at(e), ...SIZED }}><Rocker /></div>
    case 'leds': return null // small indicator holes are not drawn (drawing spec)
    // `round` — the air outlet of a supply: a circle of holes with a rim, as the unit has it; otherwise a plain grille
    case 'vent': return e.variant === 'round'
      ? <div className={`absolute ${CENTER}`} style={{ ...at(e), ...SIZED }}><span className={`rounded-full border border-hw-border flex ${CENTER}`} style={{ ...GRILLE, ...SHAPE_IN(1, 1) }}><Fan className="w-[62%] h-[62%] text-text-muted/70" strokeWidth={1.5} /></span></div>
      : <div className="absolute rounded-[2px] opacity-40" style={{ ...at(e), backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1.2px, transparent 1.5px)', backgroundSize: '5px 5px' }} />
    case 'panel': return <Panel e={e} />
    case 'optical': return <Optical e={e} />
    case 'io': return <Io e={e} />
    case 'antenna': return <div className="absolute flex items-center justify-center" style={{ ...at(e), ...SIZED }}><span className="rounded-full border-2 border-amber-300/70 bg-amber-500/20" style={SHAPE_IN(1, 1)} /></div>
    case 'label': return <div className="absolute flex items-center" style={at(e)}><Caption k={0.13} className="text-text-primary">{e.label}</Caption></div>
    case 'button': return <Button e={e} />
  }
}

// ── port plates ──
// Ports standing together sit on a plate of their own, as on the old rear-panel scheme: a dark rounded box with a thin
// edge around the group. Drawn automatically for every template, so no layout has to carry it; a group the layout
// already put on its own plate (tile, I/O module, supply, slot, panel) is left alone.
const PORTISH = new Set(['nic', 'sfp', 'bmc', 'mgmt', 'console', 'usb', 'vga', 'serial', 'sas', 'scsi', 'ps2', 'esata', 'display'])
const HOLDERS = new Set(['tile', 'io', 'psu', 'slot', 'plate'])
const BLOCKERS = new Set(['bays', 'fan', 'tile', 'psu', 'io', 'optical'])
const join = (a: Rect, b: Rect): Rect => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) })
interface Rect { x0: number; y0: number; x1: number; y1: number }
/** plates (in panel percent) around the groups of ports of one side */
function portPlates(elements: FaceElement[], units: number, PANEL_MM: number): Rect[] {
  const hMm = units * 44.45
  const mm = (e: FaceElement): Rect => ({ x0: (e.x / 100) * PANEL_MM, y0: (e.y / 100) * hMm, x1: ((e.x + e.w) / 100) * PANEL_MM, y1: ((e.y + e.h) / 100) * hMm })
  const holders = elements.filter((e) => HOLDERS.has(e.type)).map(mm)
  const inside = (r: Rect) => holders.some((h) => { const cx = (r.x0 + r.x1) / 2, cy = (r.y0 + r.y1) / 2; return cx >= h.x0 && cx <= h.x1 && cy >= h.y0 && cy <= h.y1 })
  const ports = elements
    .filter((e) => PORTISH.has(e.type) || e.type === 'button' || e.type === 'leds' || e.type === 'panel')
    .map(mm).filter((r) => !inside(r))
  // ports less than ~18 mm apart share a zone; then the nearest zones join until a side has at most three — a
  // server's rear reads as two or three areas of connectors, not a frame around every port. Zones never swallow a
  // drive cage, a fan or a power supply.
  const GAP = 18, MAX = 3
  const near = (a: Rect, b: Rect) => a.x0 - GAP <= b.x1 && b.x0 - GAP <= a.x1 && a.y0 - GAP <= b.y1 && b.y0 - GAP <= a.y1
  const group = ports.map((_, i) => i)
  const root = (i: number): number => (group[i] === i ? i : (group[i] = root(group[i])))
  for (let i = 0; i < ports.length; i++) for (let j = i + 1; j < ports.length; j++) if (near(ports[i], ports[j])) group[root(i)] = root(j)
  const byRoot = new Map<number, Rect>()
  ports.forEach((r, i) => { const k = root(i), b = byRoot.get(k); byRoot.set(k, b ? join(b, r) : { ...r }) })
  const list = [...byRoot.values()]
  const blockers = elements.filter((e) => BLOCKERS.has(e.type)).map(mm)
  const blocked = (r: Rect) => blockers.some((b) => { const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2; return cx > r.x0 && cx < r.x1 && cy > r.y0 && cy < r.y1 })
  while (list.length > MAX) {
    let best: [number, number, number] | null = null
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const m = join(list[a], list[b])
      if (blocked(m)) continue
      const d = Math.max(0, list[b].x0 - list[a].x1, list[a].x0 - list[b].x1) + Math.max(0, list[b].y0 - list[a].y1, list[a].y0 - list[b].y1)
      if (!best || d < best[2]) best = [a, b, d]
    }
    if (!best) break
    list[best[0]] = join(list[best[0]], list[best[1]]); list.splice(best[1], 1)
  }
  // room around a zone: a little at the sides and below, more above for the port names
  const PAD = 3.5, TOP = 7
  return list.map((b) => ({
    x0: Math.max(0.4, ((b.x0 - PAD) / PANEL_MM) * 100), x1: Math.min(99.6, ((b.x1 + PAD) / PANEL_MM) * 100),
    y0: Math.max(2, ((b.y0 - TOP) / hMm) * 100), y1: Math.min(98, ((b.y1 + PAD) / hMm) * 100),
  }))
}

/** a rack ear: the mounting flange at each side of a rack device, with its two screw holes */
export function RackEar() {
  return (
    <span className="w-5 shrink-0 self-stretch rounded-xs bg-linear-to-b from-hw-edge to-hw-ear-bottom border border-hw-border flex flex-col items-center justify-around py-1">
      <span className="h-1.5 w-1.5 rounded-full bg-black/60" />
      <span className="h-1.5 w-1.5 rounded-full bg-black/60" />
    </span>
  )
}

/** a panel of `units` rack units drawn from elements; children are drawn over it (the editor's handles) */
export default function Face({ elements, units, children, className = '', state = null, model, panelMm = 482.6 }: { elements: FaceElement[]; units: number; children?: ReactNode; className?: string; state?: FaceState | null; model?: string; panelMm?: number }) {
  return (
    <PanelW.Provider value={panelMm}><State.Provider value={state}><Units.Provider value={Math.max(1, units)}><Model.Provider value={model}><HasPower.Provider value={elements.some((e) => e.type === 'button' && /power|pwr/i.test(e.label ?? ''))}><FanCount.Provider value={elements.filter((e) => e.type === 'fan').reduce((n, e) => n + Math.max(1, e.fans ?? 1), 0)}>
    <div className={`relative w-full h-full ${className}`} style={{ containerType: 'size' }}>
      {/* the panel's scale lives on this inner layer: `cqh` here measures the panel above it (an element cannot
          measure itself), and both are registered lengths, so they are computed once and inherited as pixels */}
      {/* the chassis' own perforation, faint so it does not compete with the parts */}
      <div aria-hidden className="absolute inset-0 pointer-events-none opacity-[0.22]" style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 0.9px, transparent 1.3px), radial-gradient(circle, rgb(var(--hw-border)) 0.9px, transparent 1.3px)', backgroundSize: '6px 5.2px', backgroundPosition: '0 0, 3px 2.6px' }} />
      <div className="absolute inset-0" style={{ ['--u' as string]: `${100 / Math.max(1, units)}cqh`, ['--mm' as string]: `calc(${100 / Math.max(1, units)}cqh / 44.45)` } as CSSProperties}>
        {portPlates(elements, Math.max(1, units), panelMm).map((r, i) => (
          <div key={`plate-${i}`} aria-hidden className="absolute rounded-xs bg-hw-deep border border-hw-edge-dim pointer-events-none" style={{ left: `${r.x0}%`, top: `${r.y0}%`, width: `${r.x1 - r.x0}%`, height: `${r.y1 - r.y0}%` }} />
        ))}
        {elements.map((e, i) => (
        <div key={i} data-el={i} data-type={e.type} className="contents">
          <Element e={e} />
          {e.title && !e.image && <div className="absolute pointer-events-none" style={at(e)}><Tag below={capBelow(e)}>{e.title}</Tag></div>}
        </div>
      ))}
        {children}
      </div>
    </div>
    </FanCount.Provider></HasPower.Provider></Model.Provider></Units.Provider></State.Provider></PanelW.Provider>
  )
}
