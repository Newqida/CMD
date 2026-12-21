'use client'

// One place on /infrastructure, drawn like the hardware diagram of a single-site install: every rack with its
// devices top to bottom by U, each from its template (LiveFace) with what is known about it lit up — the ports an
// agent sees a link on, the disks it sees and how they are, the ends of every cable the registry knows — and the
// cables themselves between the devices of this place. A cable that leaves the place is a tag under its device.
// What stands in no rack (towers, laptops, servers agents report from with no place set) is drawn beside.
// The plain placement by U, where devices are dragged, is Inventory's rack view.

import Link from 'next/link'
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { ChevronDown, ChevronRight, ExternalLink, MapPin, Server as ServerIcon, Thermometer, Zap } from 'lucide-react'
import ScaleToFit from '@/components/ScaleToFit'
import DeviceFace, { TowerFace, type LivePorts } from '@/components/registry/DeviceFace'
import type { DeviceRow } from '@/components/registry/api'
import type { FaceState } from '@/components/hw/Face'
import { TEMPLATES } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'
import type { InfraLocation, InfraMachine, InfraRack } from '@/lib/infraLocations'
import { anchorsOf, bayStates, freeRuns, livePorts, type DrawComponent, type DrawIface } from '@/lib/rackDrawing'
import LiveFace, { hasFace } from './LiveFace'
import CableLayer, { type Cable } from './CableLayer'
import { CHASSIS, Row, Tag, TipBody, type Hover } from './HardwareRackParts'
import { liveBays, liveServer } from './liveState'
import { InsideFans } from './RackExtras'

export interface CableRow { id: number; aInterfaceId: number; bInterfaceId: number; kind: string; status: string; label: string | null }
export interface Wiring { ifaces: DrawIface[]; cables: CableRow[]; components: DrawComponent[] }
export type HwSide = 'front' | 'rear'

const CABLE_COLOR: Record<string, string> = { copper: 'rgb(var(--accent))', fiber: 'rgb(56 189 248)', sas: 'rgb(var(--hw-sas))', usb: 'rgb(251 191 36)', power: 'rgb(248 113 113)' }
const unitsOf = (templateId: string | null) => (templateId && TEMPLATES[templateId]?.units) || 1

/** a fold header: a chevron, a title and what is in it */
export function Fold({ open, onToggle, icon, title, sub, right, level = 0 }: {
  open: boolean; onToggle: () => void; icon?: ReactNode; title: string; sub?: ReactNode; right?: ReactNode; level?: number
}) {
  return (
    <div className={`flex flex-wrap items-center gap-2 ${level === 0 ? 'px-4 py-3' : 'py-1.5'}`}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 items-center gap-2 text-left hover:text-accent">
        {open ? <ChevronDown size={14} className="shrink-0 text-text-muted" /> : <ChevronRight size={14} className="shrink-0 text-text-muted" />}
        {icon}
        <span className={`truncate ${level === 0 ? 'text-sm font-medium text-text-primary' : 'text-xs font-medium text-text-primary'}`}>{title}</span>
      </button>
      {sub && <span className="text-xs text-text-muted">{sub}</span>}
      {right && <span className="ml-auto flex items-center gap-2">{right}</span>}
    </div>
  )
}

export default function PlaceHardware({ l, devices, wiring, side, hover, isOpen, toggle }: {
  l: InfraLocation; devices: DeviceRow[]; wiring: Wiring; side: HwSide; hover: Hover
  isOpen: (key: string, byDefault?: boolean) => boolean; toggle: (key: string, byDefault?: boolean) => void
}) {
  const t = useTranslations('infrastructure.places')
  const th = useTranslations('infrastructure.hw')
  const tr = useTranslations('registry')
  const machineOf = new Map(l.machines.map((m) => [m.key, m]))
  const devById = new Map(devices.map((d) => [d.id, d]))
  const reporting = l.machines.filter((m) => m.reporting).length
  const placeKey = `place:${l.key}`
  const open = isOpen(placeKey)

  // what this place holds: devices in its racks, and the machines in no rack
  const rackIds = new Set(l.racks.map((r) => r.id))
  const inRack = (r: InfraRack) => devices.filter((d) => d.rackId === r.id && d.status !== 'decommissioned')
  const beside = l.machines.filter((m) => m.rackId === null || !rackIds.has(m.rackId))

  // ── cables: both ends drawn here → a line; one end elsewhere → a tag under the device ──
  const drawn = new Set<number>([...l.racks.flatMap((r) => inRack(r).filter((d) => d.positionU !== null).map((d) => d.id)),
    ...beside.filter((m) => m.key.startsWith('dev:')).map((m) => Number(m.key.slice(4)))])
  const ifaceById = new Map(wiring.ifaces.map((i) => [i.id, i]))
  const siblingsOf = (deviceId: number) => wiring.ifaces.filter((i) => i.deviceId === deviceId)
  const endOf = (i: DrawIface) => {
    const d = devById.get(i.deviceId)
    return anchorsOf(i, siblingsOf(i.deviceId), d?.role ?? 'server', machineOf.get(`dev:${i.deviceId}`)?.live)
  }
  const cables: Cable[] = []
  const linked = new Map<number, Record<string, { up: boolean | null }>>()
  const tipsOf = new Map<number, Record<string, ReactNode>>()
  const outside = new Map<number, { iface: string; far: string; farIface: string; href: string }[]>()
  const mark = (dev: number, anchors: string[], up: boolean | null, tip: ReactNode) => {
    if (!anchors.length) return
    linked.set(dev, { ...(linked.get(dev) ?? {}), [anchors[0]]: { up } })
    tipsOf.set(dev, { ...(tipsOf.get(dev) ?? {}), [anchors[0]]: tip })
  }
  for (const c of wiring.cables) {
    const a = ifaceById.get(c.aInterfaceId), b = ifaceById.get(c.bInterfaceId)
    if (!a || !b) continue
    const da = devById.get(a.deviceId), db = devById.get(b.deviceId)
    const planned = c.status === 'planned'
    const tip = (from: DrawIface, to: DrawIface) => (
      <TipBody title={`${devById.get(from.deviceId)?.name ?? '?'} · ${from.name}`} health={planned ? 'empty' : 'ok'} healthLabel={tr(`v.${c.status}` as 'v.connected')}>
        <Row k={tr('to', { device: devById.get(to.deviceId)?.name ?? '?', iface: to.name })} v="" />
        <Row k={tr(`v.${c.kind}` as 'v.copper')} v={c.label ?? ''} />
      </TipBody>
    )
    const ea = endOf(a), eb = endOf(b)
    mark(a.deviceId, ea, planned ? null : true, tip(a, b))
    mark(b.deviceId, eb, planned ? null : true, tip(b, a))
    const hereA = drawn.has(a.deviceId), hereB = drawn.has(b.deviceId)
    if (hereA && hereB) {
      cables.push({
        id: `c${c.id}`, color: CABLE_COLOR[c.kind] ?? 'rgb(var(--text-muted))', opacity: planned ? 0.45 : 0.8,
        from: { dev: `dev:${a.deviceId}`, anchor: ea, edge: 'bottom', fallback: true },
        to: { dev: `dev:${b.deviceId}`, anchor: eb, edge: 'top', fallback: true },
        tip: tip(a, b),
      })
    } else if (hereA !== hereB) {
      const [near, far, fd] = hereA ? [a, b, db] : [b, a, da]
      outside.set(near.deviceId, [...(outside.get(near.deviceId) ?? []), { iface: near.name, far: fd?.name ?? '?', farIface: far.name, href: `/inventory/${far.deviceId}` }])
    }
  }

  const stateOf = (deviceId: number | null, m: InfraMachine | undefined, templateId: string | null): FaceState => {
    const tpl = templateId ? TEMPLATES[templateId] : undefined
    const bays = (tpl ? faceLayout(tpl)?.front ?? [] : []).filter((e) => e.type === 'bays')
    const first = bays.length ? Math.min(...bays.map((e) => e.first ?? 0)) : 0
    const count = bays.reduce((n, e) => n + (e.count ?? 0), 0)
    const comps = deviceId === null ? [] : wiring.components.filter((c) => c.deviceId === deviceId)
    const disks = bayStates(first, count, comps, m?.live)
    const ports: FaceState['ports'] = { ...livePorts(m?.live) }
    // a cable the registry knows lights its port unless the agent says the link is down
    for (const [k, v] of Object.entries(deviceId === null ? {} : linked.get(deviceId) ?? {})) if (!(k in ports)) ports[k] = v
    const tips: Record<string, ReactNode> = { ...(deviceId === null ? {} : tipsOf.get(deviceId) ?? {}) }
    m?.live?.nics.forEach((x, i) => {
      tips[`nic:${i + 1}`] ??= <TipBody title={x.name} health={x.up ? 'ok' : 'empty'} healthLabel={x.up ? t('linkUp') : t('linkDown')} />
    })
    const bayState: FaceState['bays'] = {}
    // what is known about the disks says which bays are empty too; with nothing known the caddies stay as drawn
    const known = comps.some((c) => c.kind === 'disk') || (m?.live?.disks.length ?? 0) > 0
    if (known) for (const e of bays) for (let i = 0; i < (e.count ?? 0); i++) bayState[(e.first ?? 0) + i] = { h: 'empty' }
    for (const [k, v] of Object.entries(disks)) {
      bayState[Number(k)] = { h: v.h, color: v.h === 'ok' ? 'rgb(var(--accent) / 0.85)' : undefined }
      tips[`bay:${k}`] = <TipBody title={t('bay', { n: k })} sub={v.title} health={v.h} healthLabel={t(`disk.${v.h}`)} />
    }
    // a disk its RAID controller keeps to itself: there, and nothing more is known
    const hidden = (m?.live?.disks ?? []).filter((d) => d.hidden && d.at !== undefined && d.at < count).map((d) => first + (d.at as number))
    for (const n of hidden) if (bayState[n]?.h === 'ok') tips[`bay:${n}`] = <TipBody title={t('bay', { n })} sub={t('hiddenDisk')} health="ok" healthLabel={t('disk.ok')} />
    // a shelf: the drawing says which bay, SMART says the rest
    if (m?.bays?.some((b) => b.disk)) Object.assign(bayState, liveBays(m.bays.filter((b) => b.disk), th, false, tips))
    const plain: FaceState = { ports, bays: bayState, tips, hover }
    // the iron's sensors, when the server's exporters report them: the same drawing state the single-site
    // diagram builds — LCD with watts and inlet, supplies, SMART in the bay tooltips, port traffic
    if (!m?.hw || tpl?.kind !== 'server') return plain
    const rich = liveServer(m.hw, { entry: { entry: { device: m.key, template: tpl.id }, tpl, title: '' }, usbTarget: (x) => x }, side, th, hover)
    // the registry's own placement of disks by bay wins over the order the agent lists them in
    const placed = comps.some((c) => c.kind === 'disk' && c.slot !== null && /^\d+$/.test(c.slot.trim()))
    if (placed || !m.hw.bays.length) {
      rich.bays = bayState
      for (const k of Object.keys(tips)) if (k.startsWith('bay:')) rich.tips![k] = tips[k]
    }
    if (side === 'front') for (const n of hidden) { rich.bays = { ...rich.bays, [n]: bayState[n] }; rich.tips![`bay:${n}`] = tips[`bay:${n}`] }
    // what the cables say stands where the sensors know nothing; the BMC is known only from its cable here
    if (!m.hw.bmc) { delete rich.ports!.bmc; delete rich.tips!.bmc }
    for (const [k, v] of Object.entries(ports)) if (!(k in rich.ports!)) rich.ports![k] = v
    for (const [k, v] of Object.entries(tips)) if (!k.startsWith('bay:') && !(k in rich.tips!)) rich.tips![k] = v
    return rich
  }

  const chipsOf = (m: InfraMachine | undefined, extra?: ReactNode, deviceId?: number) => (
    <>
      {extra}
      {m?.reporting && <span className="text-[0.6875rem] text-accent">● {t('reportingNow')}</span>}
      {m && !m.reporting && m.live && <span className="text-[0.6875rem] text-text-muted">● {t('quiet')}</span>}
      {m?.hw && (m.hw.watts !== null || m.hw.ambientC !== null) && (
        <span className="text-[0.6875rem] text-text-muted inline-flex items-center gap-1.5">
          {m.hw.watts !== null && <span className="inline-flex items-center gap-0.5"><Zap size={10} />{m.hw.watts} W</span>}
          {m.hw.ambientC !== null && <span className={`inline-flex items-center gap-0.5 ${m.hw.ambientC >= 32 ? 'text-red-400' : m.hw.ambientC >= 27 ? 'text-amber-300' : ''}`}><Thermometer size={10} />{m.hw.ambientC} °C</span>}
        </span>
      )}
      {m?.live && m.live.nics.length > 0 && <span className="text-[0.6875rem] text-text-muted">{t('portsUp', { n: m.live.nics.filter((x) => x.up).length, total: m.live.nics.length })}</span>}
      {(deviceId !== undefined ? outside.get(deviceId) ?? [] : []).map((o, i) => (
        <Link key={i} href={o.href} className="hover:opacity-80"><Tag>{o.iface} → {o.far} · {o.farIface}</Tag></Link>
      ))}
      {m && <Link href={m.href} className="text-[0.6875rem] text-text-muted hover:text-accent inline-flex items-center gap-0.5">{t('open')}<ExternalLink size={10} /></Link>}
    </>
  )

  /** one device drawn at full width: its template face, or a plain panel when the template has none for this side */
  const face = (key: string, name: string, templateId: string | null, role: string, m: InfraMachine | undefined, deviceId: number | null, extra?: ReactNode, slot?: number | null) => {
    const tpl = templateId ? TEMPLATES[templateId] : undefined
    const chips = chipsOf(m, extra, deviceId ?? undefined)
    if (tpl && hasFace(tpl, side)) {
      const drawn = <LiveFace key={key} devKey={key} tpl={tpl} side={side} name={name} state={stateOf(deviceId, m, templateId)} chips={chips} slot={slot ?? 0} />
      // the fan modules inside, behind the drive cage, when the BMC reports them
      if (side === 'front' && tpl.kind === 'server' && m?.hw?.fans.length && tpl.front.fanModules > 0) {
        return <div key={key}>{drawn}<InsideFans srv={m.hw} modules={tpl.front.fanModules} hover={hover} className="mx-[4%]" /></div>
      }
      return drawn
    }
    return (
      <div key={key} data-dev={key}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5">
          <span className="text-xs text-text-primary">{name}</span>
          {tpl && <span className="text-xs text-text-muted">{tpl.vendor} {tpl.model}</span>}
          {chips}
        </div>
        <div data-chassis style={{ height: unitsOf(templateId) * 46 }}>
          <DeviceFace templateId={templateId} role={role} side={side} name={name} sub={tr(`v.${role}` as 'v.server')} ports={stateOf(deviceId, m, templateId).ports as LivePorts} />
        </div>
      </div>
    )
  }

  const rackBody = (r: InfraRack) => {
    const list = inRack(r)
    const placed = list.filter((d) => d.positionU !== null).sort((a, b) => (b.positionU as number) + unitsOf(b.templateId) - ((a.positionU as number) + unitsOf(a.templateId)))
    const free = freeRuns(r.heightU, placed.map((d) => ({ bottom: d.positionU as number, units: unitsOf(d.templateId) })))
    const rows: { top: number; node: ReactNode }[] = [
      ...placed.map((d) => {
        const top = (d.positionU as number) + unitsOf(d.templateId) - 1
        const u = unitsOf(d.templateId) > 1 ? `U${d.positionU}–${top}` : `U${d.positionU}`
        return { top, node: face(`dev:${d.id}`, d.name, d.templateId, d.role, machineOf.get(`dev:${d.id}`), d.id, <Tag>{u}</Tag>, d.rackSlot) }
      }),
      ...free.map(([a, b]) => ({
        top: a,
        node: <div key={`free-${a}`} className="flex items-center gap-2 rounded-md border border-dashed border-border/60 px-3 py-1 text-[0.6875rem] text-text-muted font-mono">
          {a === b ? `U${a}` : `U${a}–${b}`} · {t('free', { n: a - b + 1 })}
        </div>,
      })),
    ].sort((x, y) => y.top - x.top)
    const noU = list.filter((d) => d.positionU === null)
    return (
      <div className="space-y-3">
        {rows.map((x) => x.node)}
        {noU.length > 0 && <p className="text-xs text-text-muted">{t('noU', { names: noU.map((d) => d.name).join(', ') })}</p>}
      </div>
    )
  }

  const besideBody = (
    <div className="space-y-4">
      {beside.map((m) => {
        const deviceId = m.key.startsWith('dev:') ? Number(m.key.slice(4)) : null
        const tpl = m.templateId ? TEMPLATES[m.templateId] : undefined
        // a switch is a flat box whatever is known of its model, never a tower
        if (m.role === 'switch' || (tpl && tpl.kind !== 'tower' && hasFace(tpl, side))) return face(m.key, m.name, m.templateId, m.role, m, deviceId)
        return (
          <div key={m.key} data-dev={m.key} className="flex items-end gap-4">
            <div data-chassis className="shrink-0">
              {m.role === 'laptop' ? <Laptop reporting={m.reporting} /> : <TowerFace name={m.name} sub={m.sub} templateId={m.templateId} side={side} caption={false} />}
            </div>
            <div className="min-w-0 pb-1">
              <div className="text-xs text-text-primary">{m.name}</div>
              {m.sub && <div className="text-[0.6875rem] text-text-muted">{m.sub}</div>}
              <div className="mt-1 flex flex-wrap items-center gap-2">{chipsOf(m, undefined, deviceId ?? undefined)}</div>
            </div>
          </div>
        )
      })}
    </div>
  )

  return (
    <section id={`place-${l.key}`} className="rounded-xl border border-border bg-surface min-w-0 overflow-hidden scroll-mt-4" aria-label={l.name || t('noName')}>
      <div className="border-b border-border bg-linear-to-r from-accent/10 to-transparent">
        <Fold open={open} onToggle={() => toggle(placeKey)} icon={<MapPin size={15} className="text-accent shrink-0" />} title={l.name || t('noName')}
          sub={<>{t('summary', { racks: l.racks.length, machines: l.machines.length })}{reporting > 0 && <> · <span className="text-accent">● {t('reporting', { n: reporting })}</span></>}</>} />
      </div>
      {open && (
        <div className="p-4 space-y-4">
            <ScaleToFit width={1180} minScale={0.45}>
              <CableLayer cables={cables} hover={hover}>
                <div className="space-y-5">
                  {l.racks.map((r) => {
                    const key = `rack:${r.id}`
                    const ro = isOpen(key)
                    return (
                      <div key={r.id} className="rounded-lg border border-border/60 bg-background/20 px-3 pb-3">
                        <Fold level={1} open={ro} onToggle={() => toggle(key)} icon={<ServerIcon size={13} className="text-text-muted shrink-0" />} title={r.name}
                          sub={`${r.heightU}U · ${tr('devicesN', { n: inRack(r).length })}`}
                          right={<Link href={`/inventory/rack/${r.id}`} className="text-xs text-text-muted hover:text-accent inline-flex items-center gap-1">{t('openRack')}<ExternalLink size={11} /></Link>} />
                        {ro && rackBody(r)}
                      </div>
                    )
                  })}
                  {beside.length > 0 && (
                    <div className="rounded-lg border border-dashed border-border/60 px-3 pb-3">
                      <Fold level={1} open={isOpen(`beside:${l.key}`)} onToggle={() => toggle(`beside:${l.key}`)} title={l.racks.length ? t('beside') : t('noRack')} sub={t('machinesN', { n: beside.length })} />
                      {isOpen(`beside:${l.key}`) && besideBody}
                    </div>
                  )}
                  {l.racks.length === 0 && beside.length === 0 && <p className="text-xs text-text-muted">{t('emptyPlace')}</p>}
                </div>
              </CableLayer>
            </ScaleToFit>
        </div>
      )}
    </section>
  )
}

function Laptop({ reporting }: { reporting: boolean }) {
  return (
    <div className={`${CHASSIS} w-[150px] p-1.5`}>
      <div className="h-[80px] rounded-xs bg-black/60 border border-white/10 flex items-center justify-center">
        <span className={`w-2 h-2 rounded-full ${reporting ? 'bg-accent hw-led-activity' : 'bg-text-muted'}`} />
      </div>
      <div className="mt-1 h-[8px] rounded-b-md bg-hw-edge" />
    </div>
  )
}
