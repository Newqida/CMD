// A device drawn from its template (lib/devices.ts) at rack scale — the same look as the hardware diagram on
// /infrastructure, without live data: bays, ports, PSUs and fans as the model has them. No template → a plain
// panel by role. Used by the rack view (/inventory/rack/<id>).
import { TEMPLATES, type DeviceTemplate } from '@/lib/devices'
import { CHASSIS } from '@/components/infrastructure/HardwareRackParts'
import { TowerFront } from './ServerFaces'
import Face, { RackEar } from '@/components/hw/Face'
import { faceAspect, faceLayout, standaloneSize } from '@/lib/face/auto'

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
/** link state by port anchor (nic:25, sfp:26): lit when up, outlined when a cable is planned (null) */
export type LivePorts = Record<string, { up: boolean | null } | undefined>

const PORT = 'rounded-[1px] bg-black/60 border border-white/15 min-w-0 min-h-0'
const PORT_TONE: Record<string, string> = { poe: 'border-amber-400! bg-amber-950/60!', wan: 'border-sky-400! bg-sky-950/70!', sfp: 'border-white/35! bg-black/80! rounded-[2px]!' }

/** one block of ports that fills its share of the panel (rows × columns of equal cells) */
function PortBlock({ n, rows, from, tone, live }: { n: number; rows: number; from: number; tone: (port: number) => Tone; live?: LivePorts }) {
  const cols = Math.max(1, Math.ceil(n / rows))
  return (
    <div className="grid gap-[8%_6%] h-full rounded-[2px] bg-hw-deep border border-hw-edge-dim p-[1.5%]" style={{ flex: cols, gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0,1fr))`, gridAutoFlow: rows > 1 ? 'column' : 'row' }}>
      {Array.from({ length: n }, (_, i) => {
        const t = tone(from + i)
        const anchor = `${t === 'sfp' ? 'sfp' : 'nic'}:${from + i}`
        const up = live?.[anchor]?.up
        return <span key={i} data-anchor={live ? anchor : undefined} title={live ? String(from + i) : undefined}
          className={`${PORT} ${t ? PORT_TONE[t] : ''} ${up ? 'border-accent! bg-accent/45! shadow-[0_0_4px_rgb(var(--accent))]' : up === null ? 'border-accent/50!' : ''}`} />
      })}
    </div>
  )
}

// a port cell about 1.3 times wider than tall: the share of the panel width follows from the number of columns,
// the rows and the height of the case, so 48 ports fill most of a 1U front and 5 ports a quarter of it.
// One row of ports is a lower strip than two rows, or a 5-port box gets huge jacks.
const panelH = (rows: number) => (rows > 1 ? 0.6 : 0.34)
function portShare(cols: number, rows: number, units: number, blocks: number): number {
  const aspect = (Math.max(1, units) * 44.45) / 482.6
  return Math.min(0.86, (cols * 1.3 * panelH(rows) * aspect) / rows + blocks * 0.012)
}

/** the front port panel of a switch or router: copper blocks, SFP cages, console; PoE amber, WAN blue */
function PortPanel({ tpl, live }: { tpl: Panel; live?: LivePorts }) {
  const rows = Math.max(1, tpl.ports.rows ?? 2)
  const block = Math.max(1, tpl.ports.block)
  const blocks = Math.ceil(tpl.ports.count / block)
  const sfpRows = tpl.sfp.length > 2 && rows > 1 ? 2 : 1
  const poe = new Set(tpl.poe ?? [])
  const wan = new Set(tpl.kind === 'router' ? tpl.wan : [])
  const tone = (p: number): Tone => (wan.has(p) ? 'wan' : poe.has(p) ? 'poe' : undefined)
  const cols = Array.from({ length: blocks }, (_, b) => Math.ceil(Math.min(block, tpl.ports.count - b * block) / rows)).reduce((a, c) => a + c, 0)
    + (tpl.sfp.length ? Math.ceil(tpl.sfp.length / sfpRows) * (rows / sfpRows) : 0)
  const share = portShare(cols, rows, tpl.units, blocks + (tpl.sfp.length ? 1 : 0))
  return (
    <div className="flex items-center gap-3 flex-1 justify-end pr-1 h-full">
      {tpl.console && <Console />}
      {tpl.kind === 'router' && tpl.wanLabel && !tpl.wan.some((p) => p <= tpl.ports.count + tpl.sfp.length) && <span className="w-[10px] h-[10px] rounded-full border-2 border-sky-400/70 shrink-0" title={tpl.wanLabel} />}
      <div className="flex items-stretch gap-[1.2%] shrink-0" style={{ width: `${(share * 100).toFixed(1)}%`, height: `${panelH(rows) * 100}%` }}>
        {Array.from({ length: blocks }, (_, b) => (
          <PortBlock key={b} n={Math.min(block, tpl.ports.count - b * block)} rows={rows} from={1 + b * block} tone={tone} live={live} />
        ))}
        {tpl.sfp.length > 0 && <PortBlock n={tpl.sfp.length} rows={sfpRows} from={tpl.sfp[0]} tone={() => 'sfp'} live={live} />}
      </div>
    </div>
  )
}

/** the maker's plate on a switch or router face: maker and model, power and fault lights */
function Nameplate({ vendor, model }: { vendor: string; model: string }) {
  return (
    <div className="shrink-0 self-center h-[86%] max-h-[64px] w-[120px] max-w-[26%] rounded-[2px] bg-hw-deep border border-hw-edge-dim px-1.5 flex flex-col items-center justify-center gap-[2px] text-center overflow-hidden" style={{ containerType: 'size' }}>
      <span className="text-[clamp(6px,22cqh,11px)] leading-tight text-text-primary truncate max-w-full">{vendor}</span>
      <span className="text-[clamp(6px,18cqh,10px)] leading-[1.1] text-text-muted max-w-full line-clamp-2 break-words">{model}</span>
      <span className="flex items-center gap-1.5 text-[clamp(5px,14cqh,8px)] font-mono text-text-muted">
        <span className="flex items-center gap-[2px]"><span className="h-[4px] w-[4px] rounded-full bg-accent" />PWR</span>
        <span className="flex items-center gap-[2px]"><span className="h-[4px] w-[4px] rounded-full bg-white/10" />FAULT</span>
      </span>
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

/** the back of a switch or router: a rack box has fans and an AC inlet (a PoE box a bigger supply), a desktop box a
 * DC jack and a reset hole; a router with a WAN that is not an Ethernet port shows that port (DSL, coax, fibre) */
function PanelRear({ tpl }: { tpl: Panel }) {
  const desktop = 'desktop' in tpl && !!tpl.desktop
  const otherWan = tpl.kind === 'router' && tpl.wanLabel && !tpl.wan.some((p) => p <= tpl.ports.count + tpl.sfp.length)
  return (
    <div className="flex items-center gap-3 flex-1 h-full py-[6%] pr-1">
      {desktop ? (
        <>
          <span className="flex-1" />
          {otherWan && <span className="flex flex-col items-center gap-[2px]"><span className="w-[14px] h-[10px] rounded-[2px] border border-sky-400/70 bg-sky-950/60" /><span className="text-[7px] text-sky-300/80 leading-none">{tpl.wanLabel}</span></span>}
          <span className="flex flex-col items-center gap-[2px]"><span className="w-[5px] h-[5px] rounded-full border border-white/30" /><span className="text-[7px] text-text-muted leading-none">RESET</span></span>
          <span className="flex flex-col items-center gap-[2px]"><span className="w-[10px] h-[10px] rounded-full border-2 border-white/25 bg-black/60" /><span className="text-[7px] text-text-muted leading-none">DC</span></span>
        </>
      ) : (
        <>
          <span className="h-full flex-1 max-w-[40%] rounded-[2px] bg-[radial-gradient(rgba(0,0,0,0.6)_30%,transparent_31%)] bg-size-[5px_5px] border border-white/5" />
          <span className="flex-1" />
          {otherWan && <span className="text-[8px] text-sky-300/80">{tpl.wanLabel}</span>}
          <Fan /><Fan />
          <span className={`h-[80%] ${tpl.poe?.length ? 'w-[12%]' : 'w-[7%]'} min-w-7 rounded-[2px] bg-black/40 border border-white/10 flex items-center justify-center`}><span className="w-[10px] h-[8px] rounded-[1px] border border-white/30 bg-black/70" /></span>
        </>
      )}
    </div>
  )
}

function Rear({ tpl }: { tpl: DeviceTemplate }) {
  if (tpl.kind === 'switch' || tpl.kind === 'router') return <PanelRear tpl={tpl} />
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

export default function DeviceFace({ templateId, side, name, sub, tone, role, ports }: {
  templateId: string | null; side: 'front' | 'rear'; name: string; sub: string; tone?: 'clash' | 'ghost' | 'drag'; role?: string
  /** link state of the front ports of a switch or router (the hardware drawing on /infrastructure) */
  ports?: LivePorts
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
  // a desktop box or a tower keeps its own shape and has no rack ears
  const standalone = tpl ? faceAspect(tpl, side) : null
  if (tpl && elements.length && standalone) return (
    <div className="h-full flex items-center justify-center">
      <div className={`${CHASSIS} ${ring} relative h-full`} style={{ aspectRatio: `${standalone}` }} title={`${name} · ${tpl.vendor} ${tpl.model}`}>
        <Face elements={elements} {...standaloneSize(tpl, standalone)} />
      </div>
    </div>
  )
  // a part-width box (a mini-PC on a shelf): no rack ears, its panel only as wide as it really is
  if (tpl && elements.length && tpl.width && tpl.width < 1) return (
    <div className={`relative h-full ${CHASSIS} ${ring}`} title={`${name} · ${tpl.vendor} ${tpl.model}`}>
      <Face elements={elements} units={Math.max(1, tpl.units)} panelMm={482.6 * tpl.width} />
      {name !== tpl.model && <span className="absolute left-[2%] top-0 max-w-[70%] truncate rounded-b-[2px] bg-black/60 px-1 text-[8px] leading-[11px] text-text-primary pointer-events-none">{name}</span>}
    </div>
  )
  if (tpl && elements.length) return (
    <div className={`h-full flex items-stretch ${CHASSIS} ${ring}`} title={`${name} · ${tpl.vendor} ${tpl.model}`}>
      <RackEar />
      <div className="relative flex-1 min-w-0">
        <Face elements={elements} units={Math.max(1, tpl.units)} />
        {/* the device's own name; a drawing of the model itself (the gallery) needs none — it would lie over the parts */}
        {name !== tpl.model && <span className={`absolute ${elements.some((e) => e.type === 'plate' && e.x < 20) ? 'right-[0.3%]' : 'left-[0.3%]'} top-0 max-w-[30%] truncate rounded-b-[2px] bg-black/60 px-1 text-[8px] leading-[11px] text-text-primary pointer-events-none`}>{name}</span>}
      </div>
      <RackEar />
    </div>
  )
  // switches and routers: a nameplate tile like the real faceplate (maker, model, PWR/FAULT), the ports in framed blocks
  if (tpl && (tpl.kind === 'switch' || tpl.kind === 'router') && side === 'front') return (
    <div className={`relative h-full flex items-stretch gap-1.5 px-1 py-[2px] ${CHASSIS} ${ring}`} title={`${name} · ${tpl.vendor} ${tpl.model}`}>
      <span className={EARS} />
      <Nameplate vendor={tpl.vendor} model={tpl.model} />
      <PortPanel tpl={tpl} live={ports} />
      <span className={EARS} />
      {name !== tpl.model && <span className="absolute left-3 top-0 max-w-[30%] truncate rounded-b-[2px] bg-black/60 px-1 text-[8px] leading-[11px] text-text-primary pointer-events-none">{name}</span>}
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
/** height of a tower face: in the rack platform and forms (sm) or in the template gallery (lg) */
const TOWER_H = { sm: 150, lg: 360 } as const

export function TowerFace({ name, sub, tone, templateId, side = 'front', size = 'sm', caption = true }: { name: string; sub: string; tone?: 'drag'; templateId?: string | null; side?: 'front' | 'rear'; size?: 'sm' | 'lg'; caption?: boolean }) {
  const tpl = templateId ? TEMPLATES[templateId] : undefined
  const tw = tpl?.kind === 'tower' ? tpl : null
  // drawn element by element after the vendor drawing (layout with its own aspect)
  const drawn = tw?.layout?.[side]
  if (tw && drawn?.length) {
    const h = TOWER_H[size], w = Math.round(h * ((side === 'rear' ? tw.layout?.aspectRear : undefined) ?? tw.layout?.aspect ?? 0.48))
    return (
      <div className={`flex flex-col items-center gap-1 ${tone === 'drag' ? 'opacity-60' : ''}`} style={{ width: Math.max(w, 88) }}>
        <div className={CHASSIS} style={{ width: w, height: h }}><Face elements={drawn} units={(h / w) * 482.6 / 44.45} /></div>
        {caption && <span className="text-[10px] text-text-primary text-center leading-tight line-clamp-2">{name}</span>}
        {caption && <span className="text-[9px] text-text-muted">{`${tw.vendor} ${tw.model}`}</span>}
      </div>
    )
  }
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
