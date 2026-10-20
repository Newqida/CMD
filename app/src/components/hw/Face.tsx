// One device panel drawn from its layout (lib/face) in the style of the hardware diagram on /infrastructure:
// drive caddies with the handle and LEDs on the left, labelled ports, supplies with inlet and fan grille.
// Sizes follow the panel: `--u` is the height of one rack unit, so a 1U box in the rack and the same box in the
// template editor look alike, only larger.
import type { CSSProperties, ReactNode } from 'react'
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
  return (
    <span className={`relative min-w-0 min-h-0 rounded-[2px] border border-hw-border bg-linear-to-b from-hw-edge-mid to-hw-slot-2 overflow-hidden flex ${vertical ? 'flex-col-reverse' : ''}`}>
      <span className={`${vertical ? 'h-[22%] w-full flex-row justify-center' : 'w-[16%] max-w-[1.6em] h-full flex-col justify-center'} shrink-0 flex items-center gap-[0.12em] bg-hw-edge border-hw-border ${vertical ? 'border-t' : 'border-r'}`} style={fs(0.11)}>
        <span className="h-[0.42em] w-[0.42em] rounded-full bg-accent/80" />
        <span className="h-[0.42em] w-[0.42em] rounded-full bg-sky-300/50" />
      </span>
      <span className={`flex-1 min-w-0 min-h-0 flex ${vertical ? 'items-start justify-center pt-[8%]' : 'items-center pl-[4%]'}`}>
        <Caption k={0.12}>{n}</Caption>
      </span>
      <span className="absolute inset-0 opacity-20 pointer-events-none" style={{ ...DOTS, left: vertical ? 0 : '30%', bottom: vertical ? '30%' : 0 }} />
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
function Rj45({ label, tone = 'bg-accent/70' }: { label?: string; tone?: string }) {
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
  const n = Math.max(1, e.count ?? 1)
  const rows = Math.max(1, e.rows ?? 1)
  const per = Math.ceil(n / rows)
  return (
    <div className="absolute grid gap-x-[3%] gap-y-[2%] items-end" style={{ ...at(e), gridTemplateColumns: `repeat(${per}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`, gridAutoFlow: rows > 1 ? 'column' : 'row' }}>
      {Array.from({ length: n }, (_, i) => e.type === 'sfp'
        ? <Sfp key={i} label={`${e.label ?? ''}${(e.first ?? 1) + i}`} />
        : <Rj45 key={i} label={n > 1 || e.label ? `${e.label ?? ''}${n > 1 ? (e.first ?? 1) + i : ''}` : undefined} />)}
    </div>
  )
}

function Sfp({ label }: { label?: string }) {
  return (
    <span className="flex flex-col items-center justify-end gap-[0.1em] min-w-0 h-full">
      <span className="w-full max-w-[1.6em] aspect-[1.6] rounded-[1px] border border-zinc-300/60 bg-black" style={fs(0.34)} />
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

function Psu({ e }: { e: FaceElement }) {
  return (
    <div className={`${BOX} bg-hw-panel flex flex-col justify-between p-[0.4%] overflow-hidden`} style={at(e)}>
      <span className="flex items-center gap-[0.3em] min-w-0" style={fs(0.13)}>
        <span className="h-[0.55em] w-[0.55em] shrink-0 rounded-full bg-accent" />
        <span className="text-text-primary truncate leading-none">{e.label ?? 'PSU'}</span>
      </span>
      <span className="flex items-end justify-between gap-[4%] min-h-0 flex-1">
        <span className="aspect-square h-full max-h-[2.2em] rounded-full border border-hw-border" style={{ ...fs(0.42), backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1px, transparent 1.3px)', backgroundSize: '4px 4px' }} />
        <Inlet />
      </span>
    </div>
  )
}

/** C14 inlet */
const Inlet = () => (
  <span className="w-[1.7em] aspect-[1.55] rounded-[3px] border border-hw-border bg-black/70 flex items-center justify-center gap-[0.18em]" style={fs(0.3)}>
    <span className="h-[36%] w-[0.1em] bg-hw-border" /><span className="h-[36%] w-[0.1em] bg-hw-border -translate-y-[20%]" /><span className="h-[36%] w-[0.1em] bg-hw-border" />
  </span>
)

function Element({ e }: { e: FaceElement }) {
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
    case 'fan':
      return (
        <div className={`${BOX} bg-hw-panel flex flex-col items-center justify-center gap-[4%] overflow-hidden`} style={at(e)}>
          <span className="aspect-square h-[62%] rounded-full border border-hw-border" style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1px, transparent 1.3px)', backgroundSize: '4px 4px' }} />
          {e.label && <Caption k={0.11}>{e.label}</Caption>}
        </div>
      )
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
          <span className="ml-auto flex gap-[0.3em]" style={fs(0.3)}>
            {Array.from({ length: e.count ?? 2 }, (_, i) => <span key={i} className="w-[1.3em] h-[0.9em] rounded-[2px] border border-hw-border bg-black flex items-center justify-center"><Caption k={0.09}>P{i + 1}</Caption></span>)}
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
export default function Face({ elements, units, children, className = '' }: { elements: FaceElement[]; units: number; children?: ReactNode; className?: string }) {
  return (
    <div className={`relative w-full h-full ${className}`} style={{ containerType: 'size', ['--u' as string]: `${100 / Math.max(1, units)}cqh` } as CSSProperties}>
      {elements.map((e, i) => <Element key={i} e={e} />)}
      {children}
    </div>
  )
}
