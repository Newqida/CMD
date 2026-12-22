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
import StatusDot from '@/components/StatusDot'
import ScaleToFit from '@/components/ScaleToFit'
import DeviceFace, { TowerFace, type LivePorts } from '@/components/registry/DeviceFace'
import type { DeviceRow } from '@/components/registry/api'
import type { FaceState } from '@/components/hw/Face'
import { TEMPLATES } from '@/lib/devices'
import { narrow } from '@/lib/registry/rackSpace'
import { pathFrom } from '@/lib/registry/cablePath'
import { faceLayout } from '@/lib/face/auto'
import type { InfraLocation, InfraMachine, InfraRack } from '@/lib/infraLocations'
import { anchorsOf, bayStates, recordedCards, livePorts, type DrawComponent, type DrawIface } from '@/lib/rackDrawing'
import { isDual, socketOf, socketsOf } from '@/lib/switchFace'
import { placeCards, type PlacedCard } from '@/lib/wires'
import LiveFace, { hasFace, ShelfFace } from './LiveFace'
import CableLayer, { type Cable } from './CableLayer'
import { CHASSIS, DevHeader, Row, Tag, TipBody, type Hover } from './HardwareRackParts'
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
    const live = machineOf.get(`dev:${i.deviceId}`)?.live
    const tpl = d?.templateId ? TEMPLATES[d.templateId] : undefined
    const list = anchorsOf(i, siblingsOf(i.deviceId), d?.role ?? 'server', live, tpl)
    // a switch that is read knows the socket of its port better than whoever wrote the cable down
    const n = Number(/^(?:nic|sfp):(\d+)$/.exec(list[0] ?? '')?.[1])
    const port = d?.role === 'switch' && n ? live?.nics[n - 1] : undefined
    return port ? [socketOf(n, port.medium, socketsOf(tpl)), ...list] : list
  }
  const cables: Cable[] = []
  // a cable somebody wrote down: the port has one, whether there is a link only the port itself knows
  const linked = new Map<number, Record<string, { up: null; cabled: boolean }>>()
  const tipsOf = new Map<number, Record<string, ReactNode>>()
  const outside = new Map<number, { iface: string; far: string; farIface: string; href: string }[]>()
  const mark = (dev: number, anchors: string[], cabled: boolean, tip: ReactNode) => {
    if (!anchors.length) return
    linked.set(dev, { ...(linked.get(dev) ?? {}), [anchors[0]]: { up: null, cabled } })
    tipsOf.set(dev, { ...(tipsOf.get(dev) ?? {}), [anchors[0]]: tip })
  }
  for (const c of wiring.cables) {
    const a = ifaceById.get(c.aInterfaceId), b = ifaceById.get(c.bInterfaceId)
    if (!a || !b) continue
    const da = devById.get(a.deviceId), db = devById.get(b.deviceId)
    const planned = c.status === 'planned'
    const tip = (from: DrawIface, to: DrawIface) => (
      <TipBody title={`${devById.get(from.deviceId)?.name ?? '?'} · ${from.name}`} health={planned ? 'empty' : 'unknown'} healthLabel={tr(`v.${c.status}` as 'v.connected')}>
        <Row k={tr('to', { device: devById.get(to.deviceId)?.name ?? '?', iface: to.name })} v="" />
        <Row k={tr(`v.${c.kind}` as 'v.copper')} v={c.label ?? ''} />
      </TipBody>
    )
    const ea = endOf(a), eb = endOf(b)
    mark(a.deviceId, ea, !planned, tip(a, b))
    mark(b.deviceId, eb, !planned, tip(b, a))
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

  /** the cards in a machine's slots: its own word, and what Inventory records */
  const cardsOf = (deviceId: number | null, m: InfraMachine | undefined, templateId: string | null) => {
    const tpl = templateId ? TEMPLATES[templateId] : undefined
    return placeCards(m?.live, recordedCards(deviceId === null ? [] : wiring.components.filter((c) => c.deviceId === deviceId), deviceId === null ? [] : siblingsOf(deviceId)),
      tpl?.kind === 'server' ? tpl.back.slots : [])
  }

  // ── cables the machines tell of themselves; between two devices Inventory has a cable for, Inventory is believed ──
  const wireTips = new Map<string, string>()
  const wiresOut = new Map<string, string[]>()
  const isDrawn = (key: string) => (key.startsWith('dev:') ? drawn.has(Number(key.slice(4))) : beside.some((m) => m.key === key))
  // a cable through a patch panel joins what stands at its two ends: the switch hears the server, not the panel
  const pathPorts = wiring.ifaces.map((i) => ({ id: i.id, name: i.name, device: { id: i.deviceId, name: '', role: devById.get(i.deviceId)?.role ?? '' } }))
  const recorded = new Set(wiring.cables.flatMap((c) => {
    const kind = c.kind === 'sas' ? 'sas' : 'copper'
    return [c.aInterfaceId, c.bInterfaceId].flatMap((from) => {
      const a = ifaceById.get(from)?.deviceId
      return pathFrom(from, pathPorts, wiring.cables).flatMap((x) => [`dev:${a}|dev:${x.device.id}|${kind}`, `dev:${x.device.id}|dev:${a}|${kind}`])
    })
  }))
  for (const m of l.machines) for (const [i, w] of (m.wires ?? []).entries()) {
    if (!isDrawn(m.key)) continue
    const deviceId = m.key.startsWith('dev:') ? Number(m.key.slice(4)) : null
    const card = w.card && Object.values(cardsOf(deviceId, m, m.templateId)).find((c) => c.bus === w.card?.bus)
    const anchor = w.anchor ?? (card && w.card && card.ports[w.card.port - 1] ? `sas:${card.ports[w.card.port - 1].name}` : undefined)
    const port = w.kind === 'sas' ? [card?.name ?? 'SAS', w.card?.port].filter(Boolean).join(' · ') : m.live?.nics[Number(w.anchor?.slice(4)) - 1]?.name ?? ''
    if (anchor) wireTips.set(`${m.key}|${anchor}`, [w.toName, w.toPort].filter(Boolean).join(' · '))
    if (recorded.has(`${m.key}|${w.to}|${w.kind}`)) continue
    if (isDrawn(w.to)) cables.push({
      id: `w${m.key}-${i}`, color: CABLE_COLOR[w.kind],
      from: { dev: m.key, anchor, edge: 'bottom', fallback: true }, to: { dev: w.to, anchor: w.toAnchors, edge: 'top', fallback: true },
      tip: (
        <TipBody title={`${m.name} · ${port}`} health="ok" healthLabel={t('linkUp')}>
          <Row k={tr('to', { device: w.toName, iface: w.toPort })} v="" />
          <div className="text-xs text-text-muted pt-1">{t(w.kind === 'sas' ? 'wireSas' : 'wireNet')}</div>
        </TipBody>
      ),
    })
    else wiresOut.set(m.key, [...(wiresOut.get(m.key) ?? []), `${port} → ${w.toName}${w.toPort ? ` · ${w.toPort}` : ''}`])
  }

  const stateOf = (deviceId: number | null, m: InfraMachine | undefined, templateId: string | null): FaceState => {
    const tpl = templateId ? TEMPLATES[templateId] : undefined
    const bays = (tpl ? faceLayout(tpl)?.front ?? [] : []).filter((e) => e.type === 'bays')
    const first = bays.length ? Math.min(...bays.map((e) => e.first ?? 0)) : 0
    const count = bays.reduce((n, e) => n + (e.count ?? 0), 0)
    const comps = deviceId === null ? [] : wiring.components.filter((c) => c.deviceId === deviceId)
    const disks = bayStates(first, count, comps, m?.live)
    // a machine that is silent has lit nothing: what it said last is told in the tooltips
    const fresh = m?.reporting !== false
    const sockets = socketsOf(tpl)
    const ports: FaceState['ports'] = { ...livePorts(m?.live, sockets, fresh) }
    // a cable the registry knows is outlined; only a port that reports itself is lit
    for (const [k, v] of Object.entries(deviceId === null ? {} : linked.get(deviceId) ?? {})) if (!(k in ports)) ports[k] = v
    const tips: Record<string, ReactNode> = { ...(deviceId === null ? {} : tipsOf.get(deviceId) ?? {}) }
    m?.live?.nics.forEach((x, i) => {
      const n = i + 1, at = socketOf(n, x.medium, sockets), dual = isDual(n, sockets)
      tips[at] ??= <TipBody title={x.name} sub={!fresh ? t('silentNow') : dual && x.up && !x.medium ? t('socketUnknown') : undefined} health={!fresh ? 'unknown' : x.up ? 'ok' : 'empty'} healthLabel={x.up ? t('linkUp') : t('linkDown')} />
      if (dual) tips[at.startsWith('nic') ? `sfp:${n}` : `nic:${n}`] ??= <TipBody title={x.name} sub={t(x.up ? 'otherSocket' : 'dualPort')} health="empty" healthLabel={t('linkDown')} />
    })
    const bayState: FaceState['bays'] = {}
    // what is known about the disks says which bays are empty too; with nothing known the caddies stay as drawn
    const known = comps.some((c) => c.kind === 'disk') || (m?.live?.disks.length ?? 0) > 0
    if (known) for (const e of bays) for (let i = 0; i < (e.count ?? 0); i++) bayState[(e.first ?? 0) + i] = { h: 'empty' }
    for (const [k, v] of Object.entries(disks)) {
      // the disk is there; how it is, a silent machine does not say
      if (fresh) bayState[Number(k)] = { h: v.h, color: v.h === 'ok' ? 'rgb(var(--accent) / 0.85)' : undefined }
      else delete bayState[Number(k)]
      tips[`bay:${k}`] = <TipBody title={t('bay', { n: k })} sub={[v.title, fresh ? '' : t('silentNow')].filter(Boolean).join(' · ')} health={fresh ? v.h : 'unknown'} healthLabel={t(`disk.${v.h}`)} />
    }
    // a disk its RAID controller keeps to itself: there, and nothing more is known
    const hidden = (m?.live?.disks ?? []).filter((d) => d.hidden && d.at !== undefined && d.at < count).map((d) => first + (d.at as number))
    for (const n of hidden) if (bayState[n]?.h === 'ok') tips[`bay:${n}`] = <TipBody title={t('bay', { n })} sub={t('hiddenDisk')} health="ok" healthLabel={t('disk.ok')} />
    // a shelf: the drawing says which bay, SMART says the rest
    if (fresh && m?.bays?.some((b) => b.disk)) Object.assign(bayState, liveBays(m.bays.filter((b) => b.disk), th, false, tips))
    // the cards in the slots: what the machine reports, under the name a person recorded when there is one
    const slots: NonNullable<FaceState['slots']> = {}
    for (const [n, c] of Object.entries(cardsOf(deviceId, m, templateId))) {
      const key = `PCIe ${n}`
      const cabled = deviceId === null ? undefined : linked.get(deviceId)
      const up = (p: PlacedCard['ports'][number]) => p.up || (p.kind === 'sas' && cabled?.[`sas:${p.name}`]?.cabled === true)
      slots[key] = { name: c.name, ports: c.ports.map((p) => ({ name: p.name, h: up(p) ? 'ok' as const : 'empty' as const, kind: p.kind })) }
      tips[`slot:${key}`] = <TipBody title={`${key} · ${c.name}`} sub={c.guessed ? t('slotGuessed') : undefined} health="ok" healthLabel={t('disk.ok')} />
      for (const p of c.ports) if (p.kind === 'sas') tips[`sas:${p.name}`] ??= <TipBody title={th('hbaPort', { name: c.name, port: p.name })} sub={wireTips.get(`${m?.key}|sas:${p.name}`)} health={up(p) ? 'ok' : 'empty'} healthLabel={up(p) ? t('linkUp') : t('linkDown')} />
    }
    const plain: FaceState = { ports, bays: bayState, tips, hover, slots }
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
    // a card from the rack's records (with its SAS links) wins; the rest come from the machine
    for (const k of Object.keys(slots)) if (!rich.slots?.[k]) rich.tips![`slot:${k}`] = tips[`slot:${k}`]
    rich.slots = { ...slots, ...rich.slots }
    // a slot is empty when the machine reports its slots and names no card there; otherwise nobody knows
    if (!m.live?.slotsKnown) for (const k of Object.keys(rich.tips!)) {
      const label = k.startsWith('slot:') ? k.slice(5) : ''
      if (label && !rich.slots[label]) rich.tips![k] = <TipBody title={label} sub={th('noReport')} health="unknown" healthLabel={th('unknown')} />
    }
    return rich
  }

  /** lcd — the template has a front panel display, which shows the power and the inlet temperature itself */
  const chipsOf = (m: InfraMachine | undefined, extra?: ReactNode, deviceId?: number, lcd = false) => (
    <>
      {extra}
      {!lcd && m?.hw && (m.hw.watts !== null || m.hw.ambientC !== null) && (
        <span className="text-[0.6875rem] text-text-muted inline-flex items-center gap-1.5">
          {m.hw.watts !== null && <span className="inline-flex items-center gap-0.5"><Zap size={10} />{m.hw.watts} W</span>}
          {m.hw.ambientC !== null && <span className={`inline-flex items-center gap-0.5 ${m.hw.ambientC >= 32 ? 'text-red-400' : m.hw.ambientC >= 27 ? 'text-amber-300' : ''}`}><Thermometer size={10} />{m.hw.ambientC} °C</span>}
        </span>
      )}
      {(deviceId !== undefined ? outside.get(deviceId) ?? [] : []).map((o, i) => (
        <Link key={i} href={o.href} className="hover:opacity-80"><Tag>{o.iface} → {o.far} · {o.farIface}</Tag></Link>
      ))}
      {(m ? wiresOut.get(m.key) ?? [] : []).map((x) => <Tag key={x}>{x}</Tag>)}
    </>
  )
  /** the lamp before the name; a thing nobody reads (a patch panel, a UPS typed in by hand) has none */
  const lampOf = (m: InfraMachine | undefined) => (m && (m.reporting || m.live) ? <StatusDot on={m.reporting} /> : null)

  /** one device drawn at full width: its template face, or a plain panel when the template has none for this side */
  const face = (key: string, name: string, templateId: string | null, role: string, m: InfraMachine | undefined, deviceId: number | null, extra?: ReactNode) => {
    const tpl = templateId ? TEMPLATES[templateId] : undefined
    const chips = chipsOf(m, extra, deviceId ?? undefined, tpl?.kind === 'server' && tpl.front.lcd)
    if (tpl && hasFace(tpl, side)) {
      const drawn = <LiveFace key={key} devKey={key} tpl={tpl} side={side} name={name} state={stateOf(deviceId, m, templateId)} lead={lampOf(m)} href={m?.href} chips={chips} />
      // the fan modules inside, behind the drive cage, when the BMC reports them
      if (side === 'front' && tpl.kind === 'server' && m?.hw?.fans.length && tpl.front.fanModules > 0) {
        return <div key={key}>{drawn}<InsideFans srv={m.hw} modules={tpl.front.fanModules} hover={hover} className="mx-[4%]" /></div>
      }
      return drawn
    }
    return (
      <div key={key} data-dev={key}>
        <DevHeader name={name} sub={tpl && `${tpl.vendor} ${tpl.model}`} lead={lampOf(m)} href={m?.href}>{chips}</DevHeader>
        <div data-chassis style={{ height: unitsOf(templateId) * 46 }}>
          <DeviceFace templateId={templateId} role={role} side={side} name={name} sub={tr(`v.${role}` as 'v.server')} ports={stateOf(deviceId, m, templateId).ports as LivePorts} />
        </div>
      </div>
    )
  }

  const rackBody = (r: InfraRack) => {
    const list = inRack(r)
    const placed = list.filter((d) => d.positionU !== null).sort((a, b) => (b.positionU as number) + unitsOf(b.templateId) - ((a.positionU as number) + unitsOf(a.templateId)))
    // boxes narrower than the rack that stand in one unit share its shelf
    const onShelf = (d: DeviceRow) => { const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined; return !!tpl && narrow(d) && hasFace(tpl, side) }
    const rows: DeviceRow[][] = []
    for (const d of placed) {
      const mate = onShelf(d) ? rows.find((r) => onShelf(r[0]) && r[0].positionU === d.positionU) : undefined
      if (mate) mate.push(d); else rows.push([d])
    }
    const noU = list.filter((d) => d.positionU === null)
    return (
      <div className="space-y-3">
        {rows.map((row) => {
          const [d] = row
          const top = (d.positionU as number) + unitsOf(d.templateId) - 1
          const u = <Tag>{top > (d.positionU as number) ? `U${d.positionU}–${top}` : `U${d.positionU}`}</Tag>
          if (!onShelf(d)) return face(`dev:${d.id}`, d.name, d.templateId, d.role, machineOf.get(`dev:${d.id}`), d.id, u)
          return (
            <ShelfFace key={`shelf:${d.positionU}`} side={side} items={row.map((x) => {
              const m = machineOf.get(`dev:${x.id}`)
              return { tpl: TEMPLATES[x.templateId as string], devKey: `dev:${x.id}`, name: x.name, mm: x.rackMm ?? 0, state: stateOf(x.id, m, x.templateId), lead: lampOf(m), href: m?.href ?? `/inventory/${x.id}`, chips: chipsOf(m, u, x.id) }
            })} />
          )
        })}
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
              {m.role === 'laptop' ? <Laptop reporting={m.reporting} /> : <TowerFace name={m.name} sub={m.sub} templateId={m.templateId} side={side} size={tpl?.kind === 'tower' ? 'lg' : 'sm'} caption={false} state={stateOf(deviceId, m, m.templateId)} />}
            </div>
            <div className="min-w-0 pb-1">
              <div className="flex items-center gap-1.5 text-xs text-text-primary">{lampOf(m)}<Link href={m.href} className="hover:text-accent">{m.name}</Link></div>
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
          sub={t('summary', { racks: l.racks.length, machines: l.machines.length })} />
      </div>
      {open && (
        <div className="p-4 space-y-4">
            <ScaleToFit width={1180} minScale={0.45}>
              <CableLayer cables={cables} view={side} hover={hover}>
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
