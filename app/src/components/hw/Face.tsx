// One device panel drawn from its layout (lib/face) in the style of the hardware diagram on /infrastructure:
// drive caddies with the handle and LEDs on the left, labelled ports, supplies with inlet and fan grille.
// Sizes follow the panel: `--u` is the height of one rack unit, so a 1U box in the rack and the same box in the
// template editor look alike, only larger.
import { createContext, useContext, type CSSProperties, type ReactNode } from 'react'

/** Live state drawn over a face (Infrastructure). Missing entries — no data, drawn neutral. */
export type Health = 'ok' | 'warn' | 'bad' | 'empty'
export interface FaceState {
  /** by bay number: state, a colour stripe (disk role) and the hover text */
  bays?: Record<number, { h: Health; color?: string; title?: string }>
  /** network / SAS ports: key `${type}:${n}` (nic:1, sfp:25, sas:IN…) → link up */
  ports?: Record<string, boolean>
  /** power supplies and fans by their label (PSU 1, Fan 2) */
  parts?: Record<string, { h: Health; title?: string; rpm?: number }>
}
const State = createContext<FaceState | null>(null)
// rack units of the panel: elements decide their own orientation from the real proportions, not from percent
const Units = createContext(1)
/** width / height of an element in real proportions (a 19-inch panel is 482.6 mm wide, 44.45 mm per unit) */
const realAspect = (e: FaceElement, units: number) => (e.w * 482.6) / (e.h * 44.45 * units)
const LED_H: Record<Health, string> = { ok: 'bg-emerald-400', warn: 'bg-amber-400', bad: 'bg-red-500 hw-led-fault', empty: 'bg-white/10' }
import type { FaceElement } from '@/lib/face/types'

const BOX = 'absolute rounded-[0.06em] border border-hw-border'
const at = (e: FaceElement): CSSProperties => ({ left: `${e.x}%`, top: `${e.y}%`, width: `${e.w}%`, height: `${e.h}%` })
const fs = (k: number): CSSProperties => ({ fontSize: `calc(var(--u) * ${k})` })
const DOTS: CSSProperties = { backgroundImage: 'radial-gradient(circle, rgb(var(--text-muted)) 0.6px, transparent 0.8px)', backgroundSize: '4px 4px' }

function Caption({ children, k = 0.13, className = '' }: { children: ReactNode; k?: number; className?: string }) {
  return <span className={`font-mono leading-none text-text-muted truncate ${className}`} style={fs(k)}>{children}</span>
}

/** one hot-swap caddy: handle with the two LEDs on the opening side (left, or bottom when standing), bay number */
function Caddy({ n, vertical }: { n: number; vertical: boolean }) {
  const st = useContext(State)?.bays?.[n]
  if (st?.h === 'empty') return <span title={st.title ?? `${n}`} className="min-w-0 min-h-0 rounded-[2px] border border-dashed border-hw-border/60 bg-black/50 flex items-center justify-center"><Caption k={0.11}>{n}</Caption></span>
  return (
    <span title={st?.title} className={`relative min-w-0 min-h-0 rounded-[2px] border border-hw-border bg-linear-to-b from-hw-edge-mid to-hw-slot-2 overflow-hidden flex ${vertical ? 'flex-col-reverse' : ''}`}>
      <span className={`${vertical ? 'h-[22%] w-full flex-row justify-center' : 'w-[16%] max-w-[1.6em] h-full flex-col justify-center'} shrink-0 flex items-center gap-[0.12em] bg-hw-edge border-hw-border ${vertical ? 'border-t' : 'border-r'}`} style={fs(0.11)}>
        <span className={`h-[0.42em] w-[0.42em] rounded-full ${st ? LED_H[st.h] : 'bg-accent/80'}`} />
        <span className="h-[0.42em] w-[0.42em] rounded-full bg-sky-300/50" />
      </span>
      <span className={`flex-1 min-w-0 min-h-0 flex ${vertical ? 'items-start justify-center pt-[8%]' : 'items-center pl-[4%]'}`}>
        <Caption k={0.12}>{n}</Caption>
      </span>
      <span className="absolute inset-0 opacity-20 pointer-events-none" style={{ ...DOTS, left: vertical ? 0 : '30%', bottom: vertical ? '30%' : 0 }} />
      {st?.color && <span className={`absolute ${vertical ? 'inset-y-0 right-0 w-[12%]' : 'inset-x-0 bottom-0 h-[12%]'}`} style={{ background: st.color }} />}
    </span>
  )
}

function Bays({ e }: { e: FaceElement }) {
  const count = e.count ?? 0, cols = Math.max(1, e.cols ?? count), rows = Math.max(1, e.rows ?? 1)
  const vertical = e.orientation === 'vertical'
  const first = e.first ?? 0
  const byColumn = e.order ? e.order === 'column' : vertical
  return (
    <div className="absolute grid gap-[2px]" style={{ ...at(e), gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`, gridAutoFlow: byColumn ? 'column' : 'row' }}>
      {Array.from({ length: count }, (_, i) => <Caddy key={i} n={first + i} vertical={vertical} />)}
    </div>
  )
}

/** RJ-45 jack: latch slot at the bottom, link LED in the corner */
function Rj45({ label, tone = 'bg-accent/70', up }: { label?: string; tone?: string; up?: boolean }) {
  if (up !== undefined) tone = up ? 'bg-emerald-400' : 'bg-white/10'
  return (
    <span className="flex flex-col items-center justify-end gap-[0.1em] min-w-0 h-full flex-1">
      <span className="relative w-full max-w-[1.4em] aspect-[1.15] rounded-[2px] border border-hw-port-up bg-hw-port" style={fs(0.34)}>
        <span className="absolute inset-x-[18%] bottom-0 h-[32%] bg-hw-slot rounded-t-[1px]" />
        <span className={`absolute top-[10%] left-[10%] h-[18%] w-[18%] rounded-full ${tone}`} />
      </span>
      {label && <Caption k={0.1} className="text-center">{label}</Caption>}
    </span>
  )
}

function Ports({ e }: { e: FaceElement }) {
  const st = useContext(State)
  const n = Math.max(1, e.count ?? 1)
  const rows = Math.max(1, e.rows ?? 1)
  const per = Math.ceil(n / rows)
  return (
    <div className="absolute grid gap-x-[3%] gap-y-[2%] items-end" style={{ ...at(e), gridTemplateColumns: `repeat(${per}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`, gridAutoFlow: rows > 1 ? 'column' : 'row' }}>
      {Array.from({ length: n }, (_, i) => e.type === 'sfp'
        ? <Sfp key={i} label={`${e.label ?? ''}${(e.first ?? 1) + i}`} up={st?.ports?.[`sfp:${(e.first ?? 1) + i}`]} />
        : <Rj45 key={i} label={n > 1 || e.label ? `${e.label ?? ''}${n > 1 ? (e.first ?? 1) + i : ''}` : undefined} up={st?.ports?.[`nic:${(e.first ?? 1) + i}`]} />)}
    </div>
  )
}

function Sfp({ label, up }: { label?: string; up?: boolean }) {
  return (
    <span className="flex flex-col items-center justify-end gap-[0.1em] min-w-0 h-full">
      <span className={`w-full max-w-[1.6em] aspect-[1.6] rounded-[1px] border bg-black ${up === undefined ? 'border-zinc-300/60' : up ? 'border-emerald-400' : 'border-zinc-600'}`} style={fs(0.34)} />
      {label && <Caption k={0.1}>{label}</Caption>}
    </span>
  )
}

function Labelled({ e, children }: { e: FaceElement; children: ReactNode }) {
  return (
    <div className="absolute flex flex-col items-center justify-end gap-[0.1em]" style={at(e)}>
      {children}
      <Caption k={0.11}>{e.label ?? e.type.toUpperCase()}</Caption>
    </div>
  )
}

function Usb({ e }: { e: FaceElement }) {
  const n = Math.max(1, e.count ?? 1)
  const stacked = e.orientation === 'vertical'
  return (
    <div className={`absolute flex ${stacked ? 'flex-col' : 'flex-row'} items-center justify-center gap-[6%]`} style={at(e)}>
      {Array.from({ length: n }, (_, i) => <span key={i} className="block w-[70%] max-w-[1.3em] aspect-[2.4] rounded-[1px] border border-sky-300/50 bg-black" style={fs(0.34)} />)}
    </div>
  )
}

/** hot-plug supply as on the real unit: label and LEDs, fan(s) behind a guard, C14 inlet, rocker switch if it has one */
function Psu({ e }: { e: FaceElement }) {
  const part = useContext(State)?.parts?.[e.label ?? 'PSU']
  const fans = e.fans ?? 1
  const tall = realAspect(e, useContext(Units)) < 1.1
  return (
    <div title={part?.title} className={`${BOX} bg-hw-panel flex ${tall ? 'flex-col' : 'flex-row'} items-stretch gap-[3%] p-[1.5%] overflow-hidden ${part?.h === 'bad' ? 'border-red-500/80' : ''}`} style={at(e)}>
      <span className={`flex ${tall ? 'flex-row' : 'flex-col'} items-center justify-between gap-[0.3em] min-w-0 shrink-0`} style={fs(0.13)}>
        <span className="text-text-primary truncate leading-none">{e.label ?? 'PSU'}</span>
        <Leds n={3} vertical={!tall} />
      </span>
      <span className={`flex ${tall ? 'flex-col' : 'flex-row'} flex-1 min-h-0 min-w-0 items-center justify-center gap-[4%]`}>
        {Array.from({ length: fans }, (_, k) => <span key={k} className={tall ? "flex-1 self-stretch min-h-0 min-w-0" : "h-full aspect-square shrink-0"}><FanBlades /></span>)}
      </span>
      <span className={`flex ${tall ? 'flex-row' : 'flex-col'} items-center justify-center gap-[0.4em] shrink-0`}>
        <Inlet />
        {e.rocker && <Rocker />}
      </span>
    </div>
  )
}

/** a fan seen through its guard: ring, five blades, hub */
export function FanBlades({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" preserveAspectRatio="xMidYMid meet" className={`block w-full h-full ${className}`} aria-hidden>
      <circle cx="20" cy="20" r="19" fill="rgb(0 0 0 / 0.55)" stroke="rgb(var(--hw-border))" strokeWidth="1.2" />
      {[0, 72, 144, 216, 288].map((a) => (
        <path key={a} d="M20 20 C 22 12, 30 9, 33 13 C 30 17, 25 19, 20 20 Z" fill="rgb(var(--hw-border) / 0.85)" transform={`rotate(${a} 20 20)`} />
      ))}
      <circle cx="20" cy="20" r="5" fill="rgb(var(--hw-edge))" stroke="rgb(var(--hw-border))" strokeWidth="0.8" />
      <circle cx="20" cy="20" r="14" fill="none" stroke="rgb(var(--hw-border) / 0.5)" strokeWidth="0.6" />
      <circle cx="20" cy="20" r="9" fill="none" stroke="rgb(var(--hw-border) / 0.4)" strokeWidth="0.6" />
    </svg>
  )
}

/** status LEDs: power (green), fault (amber), activity (blue) … */
const LED_TONES = ['bg-emerald-400', 'bg-amber-400/80', 'bg-sky-400/80', 'bg-white/30']
function Leds({ n = 3, vertical = false }: { n?: number; vertical?: boolean }) {
  return (
    <span className={`flex ${vertical ? 'flex-col' : 'flex-row'} items-center gap-[0.25em]`} style={fs(0.13)}>
      {Array.from({ length: n }, (_, i) => <span key={i} className={`h-[0.5em] w-[0.5em] rounded-full ${LED_TONES[i % LED_TONES.length]} shadow-[0_0_3px_currentColor]`} />)}
    </span>
  )
}

/** rocker power switch */
const Rocker = () => (
  <span className="w-[0.9em] aspect-[0.75] rounded-[2px] border border-hw-border bg-black/80 flex flex-col items-center justify-center gap-[8%] p-[8%]" style={fs(0.34)}>
    <span className="h-[34%] w-full rounded-[1px] bg-white/15" /><span className="h-[34%] w-full rounded-[1px] bg-black border border-white/10" />
  </span>
)

/** mini-SAS external connector (SFF-8088 / 8644) with its caption above */
function SasPort({ name, up }: { name?: string; up?: boolean }) {
  return (
    <span className="flex flex-col items-center gap-[0.12em] min-w-0">
      {name && <span className="px-[0.3em] rounded-t-[2px] bg-black/80 text-white/80 font-mono leading-none" style={fs(0.1)}>{name}</span>}
      <span className={`w-[2em] aspect-[2.3] rounded-[2px] border bg-black flex items-center justify-center ${up === undefined ? 'border-zinc-300/50' : up ? 'border-emerald-400 shadow-[0_0_4px_rgb(52_211_153)]' : 'border-red-500/70'}`} style={fs(0.3)}>
        <span className="w-[70%] h-[38%] rounded-[1px] border border-zinc-400/40 bg-zinc-800" />
      </span>
    </span>
  )
}

/** C14 inlet */
const Inlet = () => (
  <span className="w-[1.7em] aspect-[1.55] rounded-[3px] border border-hw-border bg-black/70 flex items-center justify-center gap-[0.18em]" style={fs(0.3)}>
    <span className="h-[36%] w-[0.1em] bg-hw-border" /><span className="h-[36%] w-[0.1em] bg-hw-border -translate-y-[20%]" /><span className="h-[36%] w-[0.1em] bg-hw-border" />
  </span>
)

function Element({ e }: { e: FaceElement }) {
  const st = useContext(State)
  const units = useContext(Units)
  switch (e.type) {
    case 'bays': return <Bays e={e} />
    case 'psu': return <Psu e={e} />
    case 'power': return <div className="absolute flex flex-col items-center justify-center gap-[0.1em]" style={at(e)}><Inlet />{e.label && <Caption k={0.1}>{e.label}</Caption>}</div>
    case 'nic': case 'sfp': return <Ports e={e} />
    case 'bmc': case 'mgmt': case 'console':
      return <Labelled e={e}><Rj45 tone={e.type === 'console' ? 'bg-sky-300/70' : 'bg-pink-400/80'} /></Labelled>
    case 'usb': return <Usb e={e} />
    case 'vga': return <Labelled e={e}><span className="w-full max-w-[2.2em] aspect-[2.4] rounded-[0.25em] bg-blue-700/80 border border-blue-300/50" style={fs(0.34)} /></Labelled>
    case 'serial': return <Labelled e={{ ...e, label: e.label ?? 'COM' }}><span className="w-full max-w-[2.2em] aspect-[2.6] rounded-[0.25em] bg-teal-800/80 border border-teal-300/50" style={fs(0.34)} /></Labelled>
    case 'slot':
      return (
        <div className={`${BOX} bg-hw-deep flex items-center gap-[2%] px-[1%] overflow-hidden`} style={at(e)}>
          <Caption k={0.11} className="shrink min-w-0">{e.label}</Caption>
          <span className="flex-1 h-[40%] min-w-[10%] opacity-50" style={{ backgroundImage: 'repeating-linear-gradient(90deg, rgb(var(--hw-border)) 0 2px, transparent 2px 5px)' }} />
        </div>
      )
    case 'fan': {
      const n = Math.max(1, e.fans ?? 1), wide = realAspect(e, units) > 1.2
      return (
        <div className={`${BOX} bg-hw-panel flex ${wide ? 'flex-row' : 'flex-col'} items-center justify-center gap-[4%] p-[1%] overflow-hidden`} style={at(e)}>
          {Array.from({ length: n }, (_, k) => <span key={k} className="flex-1 self-stretch min-h-0 min-w-0"><FanBlades /></span>)}
          {e.label && <span className="absolute left-[3%] top-[2%]"><Caption k={0.1}>{e.label}</Caption></span>}
        </div>
      )
    }
    case 'sas':
      return <div className="absolute flex items-end justify-center gap-[6%]" style={at(e)}>{(e.names?.length ? e.names : Array.from({ length: e.count ?? 1 }, (_, i) => `${i + 1}`)).map((n, i) => <SasPort key={i} name={n} />)}</div>
    case 'plate':
      return (
        <div className={`${BOX} bg-hw-deep border-hw-edge-dim flex flex-col items-center justify-center gap-[6%] text-center overflow-hidden px-[2%]`} style={at(e)}>
          <span className="text-text-primary leading-none truncate max-w-full" style={fs(0.24)}>{e.label}</span>
          {e.names?.[0] && <span className="text-text-muted leading-none truncate max-w-full" style={fs(0.19)}>{e.names[0]}</span>}
          <span className="flex items-center gap-[0.5em] font-mono text-text-muted" style={fs(0.13)}>
            <span className="flex items-center gap-[0.2em]"><span className="h-[0.6em] w-[0.6em] rounded-full bg-accent" />PWR</span>
            <span className="flex items-center gap-[0.2em]"><span className="h-[0.6em] w-[0.6em] rounded-full bg-white/15" />FAULT</span>
          </span>
        </div>
      )
    case 'switch': return <div className="absolute flex items-center justify-center" style={at(e)}><Rocker /></div>
    case 'leds': return <div className="absolute flex items-center justify-center" style={at(e)}><Leds n={e.count ?? 3} vertical={e.h > e.w} /></div>
    case 'vent': return <div className="absolute rounded-[2px] opacity-40" style={{ ...at(e), backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1.2px, transparent 1.5px)', backgroundSize: '5px 5px' }} />
    case 'panel':
      return (
        <div className={`${BOX} bg-hw-panel flex flex-col justify-between p-[0.3%] overflow-hidden`} style={at(e)}>
          <span className="flex items-center gap-[0.3em]" style={fs(0.12)}>
            <span className="h-[0.9em] w-[0.9em] rounded-full border border-accent/80" title="power" />
            <span className="h-[0.4em] w-[0.4em] rounded-full bg-sky-300/70" />
          </span>
          {e.lcd && <span className="self-stretch h-[38%] rounded-[2px] bg-hw-lcd-bg border border-hw-lcd-border" />}
        </div>
      )
    case 'optical':
      return (
        <div className={`${BOX} bg-hw-deep flex items-center justify-between px-[2%]`} style={at(e)}>
          <span className="h-[14%] w-[60%] rounded-full bg-black/80 border border-hw-edge-dim" />
          <Caption k={0.1}>{e.label ?? 'DVD'}</Caption>
        </div>
      )
    case 'io':
      return (
        <div className={`${BOX} bg-hw-panel flex items-center gap-[3%] px-[2%] overflow-hidden`} style={at(e)}>
          <span className="h-[0.5em] w-[0.5em] rounded-full bg-accent shrink-0" style={fs(0.13)} />
          <Caption k={0.13} className="text-text-primary">{e.label ?? 'I/O'}</Caption>
          <span className="ml-auto flex items-end gap-[0.5em]">
            {e.names?.length
              ? e.names.map((n, i) => n.toUpperCase() === 'EMM' || n.toUpperCase() === 'MGMT' ? <span key={i} className="flex flex-col items-center gap-[0.12em]"><span className="px-[0.3em] rounded-t-[2px] bg-black/80 text-white/80 font-mono leading-none" style={fs(0.1)}>{n}</span><Rj45 tone="bg-pink-400/80" /></span> : <SasPort key={i} name={n} up={st?.ports?.[`${e.label}:${n}`]} />)
              : Array.from({ length: e.count ?? 2 }, (_, i) => <SasPort key={i} name={`P${i + 1}`} />)}
          </span>
        </div>
      )
    case 'antenna':
      return <div className="absolute flex items-center justify-center" style={at(e)}><span className="aspect-square h-[70%] rounded-full border-2 border-amber-300/70 bg-amber-500/20" title="antenna" /></div>
    case 'label': return <div className="absolute flex items-center" style={at(e)}><Caption k={0.14} className="text-text-primary">{e.label}</Caption></div>
    case 'button': return <div className="absolute flex items-center justify-center" style={at(e)}><span className="aspect-square h-[40%] max-h-[1em] rounded-full border border-hw-border bg-hw-panel" style={fs(0.3)} /></div>
  }
}

/** a panel of `units` rack units drawn from elements; children are drawn over it (the editor's handles) */
export default function Face({ elements, units, children, className = '', state = null }: { elements: FaceElement[]; units: number; children?: ReactNode; className?: string; state?: FaceState | null }) {
  return (
    <State.Provider value={state}><Units.Provider value={Math.max(1, units)}>
    <div className={`relative w-full h-full ${className}`} style={{ containerType: 'size', ['--u' as string]: `${100 / Math.max(1, units)}cqh` } as CSSProperties}>
      {elements.map((e, i) => <Element key={i} e={e} />)}
      {children}
    </div>
    </Units.Provider></State.Provider>
  )
}
