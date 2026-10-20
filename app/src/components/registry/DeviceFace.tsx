// A device drawn from its template (lib/devices.ts) at rack scale — the same look as the hardware diagram on
// /infrastructure, without live data: bays, ports, PSUs and fans as the model has them. No template → a plain
// panel by role. Used by the rack view (/inventory/rack/<id>).
import { TEMPLATES, type DeviceTemplate } from '@/lib/devices'
import { CHASSIS } from '@/components/infrastructure/HardwareRackParts'
import { TowerFront } from './ServerFaces'
import Face from '@/components/hw/Face'
import { faceLayout } from '@/lib/face/auto'

export const U_PX = 24

const EARS = 'w-2.5 shrink-0 self-stretch rounded-[2px] bg-linear-to-b from-hw-edge to-hw-ear-bottom border border-hw-border'
const JACK = 'w-[10px] h-[8px] rounded-[1px] bg-black/60 border border-white/15'
const BAY = 'rounded-[1px] bg-black/35 border border-white/10'

function Bays({ count, cols, rows }: { count: number; cols: number; rows: number }) {
  return (
    <div className="grid gap-[2px] h-full flex-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))` }}>
      {Array.from({ length: count }, (_, i) => <span key={i} className={BAY} />)}
    </div>
  )
}

type Tone = 'poe' | 'wan' | 'sfp' | undefined
const JACK_TONE: Record<string, string> = { poe: 'border-amber-400! bg-amber-950/60!', wan: 'border-sky-400! bg-sky-950/70!', sfp: 'w-[13px]! border-white/35! bg-black/75!' }

/** a block of jacks; `from` — the first port number, so PoE / WAN ports get their own colour */
const Jacks = ({ n, rows = 1, from = 1, tone }: { n: number; rows?: number; from?: number; tone?: (port: number) => Tone }) => (
  <div className="grid gap-[2px]" style={{ gridTemplateColumns: `repeat(${Math.max(1, Math.ceil(n / rows))}, auto)`, gridAutoFlow: rows > 1 ? 'column' : 'row', gridTemplateRows: rows > 1 ? `repeat(${rows}, auto)` : undefined }}>
    {Array.from({ length: n }, (_, i) => { const t = tone?.(from + i); return <span key={i} className={`${JACK} ${t ? JACK_TONE[t] : ''}`} /> })}
  </div>
)

const Psu = () => <span className="w-7 h-[70%] rounded-[2px] bg-black/40 border border-white/10" />
const Fan = () => <span className="w-[14px] h-[14px] rounded-full border border-white/15 bg-[radial-gradient(circle,rgba(0,0,0,0.6)_30%,transparent_31%)]" />
const Console = () => <span className="w-[9px] h-[7px] rounded-[1px] bg-sky-900/70 border border-sky-300/40" title="console" />

type Panel = Extract<DeviceTemplate, { kind: 'switch' | 'router' }>
/** the front port panel of a switch or router: copper blocks, SFP cages, console; PoE amber, WAN blue */
function PortPanel({ tpl }: { tpl: Panel }) {
  const rows = tpl.ports.rows ?? 2
  const block = Math.max(1, tpl.ports.block)
  const blocks = Math.ceil(tpl.ports.count / block)
  const poe = new Set(tpl.poe ?? [])
  const wan = new Set(tpl.kind === 'router' ? tpl.wan : [])
  const tone = (p: number): Tone => (wan.has(p) ? 'wan' : poe.has(p) ? 'poe' : undefined)
  return (
    <div className="flex items-center gap-3 flex-1 justify-end pr-1">
      {tpl.console && <Console />}
      {tpl.kind === 'router' && tpl.wanLabel && !tpl.wan.some((p) => p <= tpl.ports.count + tpl.sfp.length) && <span className="w-[10px] h-[10px] rounded-full border-2 border-sky-400/70" title={tpl.wanLabel} />}
      {Array.from({ length: blocks }, (_, b) => (
        <Jacks key={b} n={Math.min(block, tpl.ports.count - b * block)} rows={rows} from={1 + b * block} tone={tone} />
      ))}
      {tpl.sfp.length > 0 && <Jacks n={tpl.sfp.length} rows={tpl.sfp.length > 2 && rows > 1 ? 2 : 1} from={tpl.sfp[0]} tone={() => 'sfp'} />}
    </div>
  )
}

function Front({ tpl }: { tpl: DeviceTemplate }) {
  if (tpl.kind === 'switch' || tpl.kind === 'router') return <PortPanel tpl={tpl} />
  if (tpl.kind === 'blade') {
    const s = tpl.front.slots
    return (
      <div className="flex flex-col gap-[2px] flex-1 py-[2px]">
        <div className="grid gap-[2px] flex-1" style={{ gridTemplateColumns: `repeat(${s.cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${s.rows}, minmax(0,1fr))` }}>
          {Array.from({ length: s.count }, (_, i) => <span key={i} className="rounded-[1px] bg-black/30 border border-white/10 bg-[repeating-linear-gradient(0deg,transparent_0_3px,rgba(255,255,255,0.04)_3px_4px)]" />)}
        </div>
        <div className="flex gap-[2px] h-[14%]">{Array.from({ length: tpl.front.psus }, (_, i) => <span key={i} className="flex-1 rounded-[1px] bg-black/40 border border-white/10" />)}</div>
      </div>
    )
  }
  if (tpl.kind === 'tower') {
    const b = tpl.front.bays
    return <div className="flex items-stretch gap-2 flex-1 py-[2px]"><Bays count={b.count} cols={Math.max(b.cols, b.rows)} rows={1} /></div>
  }
  const b = tpl.front.bays
  return (
    <div className="flex items-stretch gap-2 flex-1 py-[2px]">
      <Bays count={b.count} cols={b.cols} rows={b.rows} />
      {tpl.kind === 'server' && tpl.front.lcd && <span className="w-6 self-center h-2 rounded-[1px] bg-sky-400/30 border border-sky-300/30" />}
    </div>
  )
}

function Rear({ tpl }: { tpl: DeviceTemplate }) {
  if (tpl.kind === 'switch' || tpl.kind === 'router') return <div className="flex items-center gap-2 flex-1 justify-end">{tpl.kind === 'router' && tpl.wanLabel && <span className="text-[8px] text-sky-300/80">{tpl.wanLabel}</span>}<Psu /></div>
  if (tpl.kind === 'shelf') {
    return (
      <div className="flex items-center gap-2 flex-1">
        <Psu />
        {tpl.back.ioModules.map((m) => <span key={m} className="flex-1 h-[70%] rounded-[2px] bg-black/30 border border-white/10 flex items-center justify-center gap-1"><Jacks n={tpl.back.portsPerModule} tone={() => 'sfp'} /></span>)}
        <Psu />
      </div>
    )
  }
  if (tpl.kind === 'blade') {
    return (
      <div className="flex flex-col gap-[3px] flex-1 py-[3px]">
        <div className="flex gap-1 justify-center">{Array.from({ length: tpl.back.fans }, (_, i) => <Fan key={i} />)}</div>
        <div className="grid gap-[2px] flex-1" style={{ gridTemplateColumns: `repeat(${Math.ceil(tpl.back.ioBays / 2)}, minmax(0,1fr))` }}>
          {Array.from({ length: tpl.back.ioBays }, (_, i) => <span key={i} className="rounded-[1px] bg-black/35 border border-white/10" />)}
        </div>
        <div className="flex gap-1 justify-center">{Array.from({ length: tpl.back.managers }, (_, i) => <span key={i} className="w-16 h-2 rounded-[1px] bg-sky-900/50 border border-sky-300/30" />)}</div>
      </div>
    )
  }
  if (tpl.kind === 'tower') {
    return (
      <div className="flex items-center gap-2 flex-1">
        {Array.from({ length: tpl.back.psus.count }, (_, i) => <Psu key={i} />)}
        <Jacks n={tpl.back.nics.count} />
        <div className="flex gap-1 ml-auto">{Array.from({ length: tpl.back.slots }, (_, i) => <span key={i} className="w-2 h-[60%] rounded-[1px] bg-black/30 border border-white/10" />)}</div>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-2 flex-1">
      <Psu />{tpl.back.psus.count > 1 && <Psu />}
      <Jacks n={tpl.back.nics.count} />
      <span className={JACK} title={tpl.back.bmc.label} />
      <div className="flex gap-1 ml-auto">{tpl.back.slots.map((s) => <span key={s} className="w-10 h-[60%] rounded-[1px] bg-black/30 border border-white/10" />)}</div>
    </div>
  )
}

/** Full-depth devices (servers, shelves) are seen from both sides; others only from the face they are mounted on. */
export const fullDepth = (templateId: string | null) => {
  const k = templateId ? TEMPLATES[templateId]?.kind : undefined
  return k === 'server' || k === 'shelf' || k === 'blade' || k === 'tower'
}

/** A device without a template drawn by its role: UPS (display, LEDs, grille), PDU (outlets), KVM (ports and
 *  channel LEDs), patch panel (two rows of jacks). Other roles — a plain panel with the caption. */
function RoleFace({ role, units }: { role: string; units: number }) {
  if (role === 'ups') return (
    <div className="flex items-center gap-2 flex-1">
      <span className="w-12 h-[70%] rounded-[2px] bg-hw-lcd-bg border border-hw-lcd-border" />
      <span className="flex gap-1">{['bg-green-400', 'bg-yellow-400', 'bg-red-400/60'].map(c => <span key={c} className={`w-1.5 h-1.5 rounded-full ${c}`} />)}</span>
      <span className="flex-1 h-[70%] rounded-[2px] bg-[repeating-linear-gradient(90deg,rgba(0,0,0,0.35)_0_2px,transparent_2px_5px)]" />
    </div>
  )
  if (role === 'pdu') return (
    <div className="flex items-center gap-1.5 flex-1 justify-end">
      {Array.from({ length: 8 }, (_, i) => <span key={i} className="w-3 h-3 rounded-[2px] bg-black/50 border border-white/15" />)}
    </div>
  )
  if (role === 'kvm') return (
    <div className="flex items-center gap-2 flex-1 justify-end">
      <span className="flex gap-1">{Array.from({ length: 8 }, (_, i) => <span key={i} className="w-1 h-1 rounded-full bg-accent/60" />)}</span>
      <Jacks n={8} />
    </div>
  )
  if (role === 'patch') return (
    <div className={`flex flex-col justify-center gap-[2px] flex-1 items-end`}>
      {Array.from({ length: Math.min(2, units * 2) }, (_, r) => <Jacks key={r} n={24} />)}
    </div>
  )
  return null
}

export default function DeviceFace({ templateId, side, name, sub, tone, role }: {
  templateId: string | null; side: 'front' | 'rear'; name: string; sub: string; tone?: 'clash' | 'ghost' | 'drag'; role?: string
}) {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const ring = tone === 'clash' ? 'ring-2 ring-red-400' : tone === 'drag' ? 'ring-2 ring-accent' : ''
  if (tone === 'ghost') {
    return <div className="h-full rounded-[3px] border border-dashed border-border/70 bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgba(255,255,255,0.03)_6px_12px)] flex items-center px-2 text-[10px] text-text-muted truncate">{name}</div>
  }
  // servers are drawn edge to edge like the real chassis, the name sits on the control panel
  // drawn element by element (lib/face): servers and shelves on both sides, switches and routers at the back
  const layout = tpl ? faceLayout(tpl) : null
  const elements = layout ? (side === 'front' ? layout.front : layout.rear) : []
  if (tpl && elements.length) return (
    <div className={`h-full flex items-stretch ${CHASSIS} ${ring}`} title={`${name} · ${tpl.vendor} ${tpl.model}`}>
      <span className={EARS} />
      <div className="relative flex-1 min-w-0">
        <Face elements={elements} units={Math.max(1, tpl.units)} />
        <span className="absolute left-[0.3%] top-0 max-w-[30%] truncate rounded-b-[2px] bg-black/60 px-1 text-[8px] leading-[11px] text-text-primary pointer-events-none">{name}</span>
      </div>
      <span className={EARS} />
    </div>
  )
  return (
    <div className={`h-full flex items-stretch gap-1.5 px-1 py-[2px] ${CHASSIS} ${ring}`}>
      <span className={EARS} />
      <div className="flex flex-col justify-center min-w-0 w-28 shrink-0">
        <span className="text-[10px] leading-tight text-text-primary truncate">{name}</span>
        {(tpl?.units ?? 1) > 1 && <span className="text-[9px] leading-tight text-text-muted truncate">{sub}</span>}
      </div>
      {tpl ? (side === 'front' ? <Front tpl={tpl} /> : <Rear tpl={tpl} />)
        : (side === 'front' && role && <RoleFace role={role} units={1} />) || <span className="flex-1 self-center text-right text-[9px] text-text-muted truncate">{sub}</span>}
      <span className={EARS} />
    </div>
  )
}

/** A tower (floor-standing) machine — drawn next to the rack, not in it. With a tower template its drive bays,
 *  optical drive and USB are drawn from the model; without one — a generic case. */
export function TowerFace({ name, sub, tone, templateId }: { name: string; sub: string; tone?: 'drag'; templateId?: string | null }) {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const tw = tpl?.kind === 'tower' ? tpl : null
  return (
    <div className={`w-[88px] flex flex-col items-center gap-1 ${tone === 'drag' ? 'opacity-60' : ''}`}>
      <div className={`w-[72px] h-[150px] ${CHASSIS} p-1.5 flex flex-col gap-1`}>
        {tw ? <TowerFront tpl={tw} /> : (
          <>
            <span className="h-3 rounded-[1px] bg-black/40 border border-white/10" />
            <span className="h-3 rounded-[1px] bg-black/40 border border-white/10" />
            <span className="flex-1 rounded-[2px] bg-[repeating-linear-gradient(0deg,rgba(0,0,0,0.35)_0_2px,transparent_2px_5px)]" />
          </>
        )}
        <span className="self-center w-2 h-2 rounded-full border border-accent/60" />
      </div>
      <span className="text-[10px] text-text-primary text-center leading-tight line-clamp-2">{name}</span>
      <span className="text-[9px] text-text-muted">{tw ? `${tw.vendor} ${tw.model}` : sub}</span>
    </div>
  )
}
