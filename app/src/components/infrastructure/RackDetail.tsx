'use client'
// The "Detailed" view of /infrastructure: every device drawn from its template (LiveFace) with the same live data and
// tooltips as the scheme view, the caption chips, the fans inside the server, the disk-role legend and the cables:
// switch port → server, HBA SAS ports → shelf I/O modules, server USB → shelf service port.
import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import type { rackOfKind } from '@/lib/devices'
import type { HardwareSnapshot, HwSas, HwServer, HwShelf, HwSwitch } from '@/lib/collect/collectors/hardware'
import LiveFace, { hasFace } from './LiveFace'
import RackSwitch from './RackSwitch'
import CableLayer, { type Cable } from './CableLayer'
import { liveServer, liveShelf, liveSwitch } from './liveState'
import { SwitchChip, RaidChips, ShelfChips, InsideFans } from './RackExtras'
import { type Health, type Hover, Row, TipBody, sinceShort } from './HardwareRackParts'

type Sw = { r: ReturnType<typeof rackOfKind<'switch'>>[number]; d: HwSwitch }
type Srv = { r: ReturnType<typeof rackOfKind<'server'>>[number]; d: HwServer }
type Sh = { r: ReturnType<typeof rackOfKind<'shelf'>>[number]; d: HwShelf }

const NO_SAS: HwSas = { hba: '', ports: [], expanders: 0 }
const SAS_PORT_NAMES = (i: number) => (i === 0 ? ['DP-1', '1', 'P1', 'IN'] : ['DP-2', '2', 'P2', 'OUT'])

export default function RackDetail({ hw, view, swList, srvList, shList, hover, peerName }: {
  hw: HardwareSnapshot; view: 'front' | 'back'; swList: Sw[]; srvList: Srv[]; shList: Sh[]; hover: Hover; peerName: (p: string) => string
}) {
  const t = useTranslations('infrastructure.hw')
  const side = view === 'front' ? 'front' : 'rear'
  const portOfPeer = (peer: string | null | undefined) => {
    if (!peer) return undefined
    for (const s of swList) { const port = s.d.ports.find(p => p.peers.includes(peer)); if (port) return { sw: s, port } }
    return undefined
  }
  const usbTarget = (to: string) => hw.peerNames[to] ?? shList.find(x => x.d.key === to)?.r.title ?? to
  const cables: Cable[] = []
  const blocks: ReactNode[] = []

  // switches first, then each server followed by its shelves, then shelves without a server
  for (const x of swList) {
    blocks.push(hasFace(x.r.tpl, side)
      ? <LiveFace key={x.d.key} devKey={x.d.key} tpl={x.r.tpl} side={side} state={liveSwitch(x.d, x.r, peerName, hover)} name={x.r.title} chips={<SwitchChip sw={x.d} />} />
      : <RackSwitch key={x.d.key} entry={x.r} sw={x.d} net={hw.net} hover={hover} peerName={peerName} />)
  }
  const used = new Set<string>()
  const shelfBlock = (x: Sh, sas: HwSas, server?: Srv) => (
    <LiveFace key={x.d.key} devKey={x.d.key} tpl={x.r.tpl} side={side} name={x.r.title}
      state={liveShelf(x.d, { entry: x.r, sas, server: server?.r }, side, t, hover)}
      chips={<ShelfChips shelf={x.d} hover={hover} />} />
  )
  for (const srv of srvList) {
    const upl = portOfPeer(srv.r.entry.device in hw.peerNames ? srv.r.entry.device : hw.hostPeer)
    const uplink = upl ? { sw: upl.sw.r.title ?? upl.sw.d.name, port: upl.port.port } : undefined
    blocks.push(
      <LiveFace key={srv.d.key} devKey={srv.d.key} tpl={srv.r.tpl} side={side} name={srv.r.title}
        state={liveServer(srv.d, { entry: srv.r, uplink, usbTarget }, side, t, hover)}
        chips={<RaidChips srv={srv.d} />}
        below={side === 'front' ? <InsideFans srv={srv.d} modules={srv.r.tpl.front.fanModules} hover={hover} className="mx-3" /> : undefined} />,
    )
    // network: the switch port the server is seen on → the chassis (front) or its first linked NIC (rear)
    if (upl) {
      const up = upl.port.up
      const color = up ? 'rgb(var(--accent))' : upl.port.lostSince ? 'rgb(var(--c-bad))' : 'rgb(var(--text-muted))'
      const nic = srv.d.nics.findIndex(n => n.up)
      cables.push(side === 'front'
        ? { id: `net-${srv.d.key}`, from: { dev: upl.sw.d.key, anchor: `nic:${upl.port.port}`, edge: 'bottom' }, to: { dev: srv.d.key, edge: 'top' }, color, vertical: true }
        : { id: `net-${srv.d.key}`, from: { dev: srv.d.key, anchor: `nic:${nic >= 0 ? nic + 1 : 1}`, edge: 'top' }, to: { dev: upl.sw.d.key, edge: 'bottom' }, color, vertical: true })
    }
    const mine = shList.filter(x => x.d.attachedTo === srv.d.key)
    for (const sh of mine) {
      used.add(sh.d.key)
      blocks.push(shelfBlock(sh, srv.d.sas, srv))
      if (side !== 'rear') continue
      const card = srv.r.entry.cards?.find(c => (c.sasPorts ?? 0) > 0)
      srv.d.sas.ports.forEach((p, i) => {
        const h: Health = p.lanesUp === 0 ? (p.lostSince ? 'bad' : 'unknown') : p.lanesUp < p.lanes ? 'warn' : 'ok'
        if (h === 'unknown') return // a cable gone for a long time is not drawn
        const mod = sh.d.ioModules.find(m => m.hbaPort === p.port)?.module ?? sh.d.ioModules.find(m => m.module === p.port)?.module ?? sh.d.ioModules[i]?.module ?? p.port
        const color = h === 'ok' ? 'rgb(var(--hw-sas))' : h === 'warn' ? 'rgb(var(--c-warn))' : 'rgb(var(--c-bad))'
        cables.push({
          id: `sas-${sh.d.key}-${p.port}`, color, opacity: h === 'ok' ? 0.75 : 0.9,
          from: { dev: srv.d.key, anchor: `sas:${p.port}`, edge: 'bottom' },
          to: { dev: sh.d.key, anchor: SAS_PORT_NAMES(0).flatMap(n => [`I/O ${mod}:${n}`, `${mod}:${n}`]), edge: 'top' },
          tip: (
            <TipBody title={`SAS ${p.port} · ${p.lanesUp ? `${p.lanesUp}×${p.gbit}G` : '—'}`} sub={`${srv.r.title} · ${card?.name ?? srv.d.sas.hba} · ${p.port}  →  ${sh.r.title} · ${t('ioModule', { m: mod })}`} health={h} healthLabel={t(h)}>
              <Row k="" v={p.lanesUp ? t('sasLanes', { up: p.lanesUp, total: p.lanes, gbit: p.gbit }) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('sasDown')} />
            </TipBody>
          ),
        })
      })
      for (const l of srv.r.entry.usbLinks ?? []) {
        if (l.to !== sh.d.key) continue
        const mod = l.module ?? sh.d.ioModules[0]?.module ?? 'A'
        cables.push({
          id: `usb-${sh.d.key}-${l.port}`, color: 'rgb(251 191 36)', opacity: 0.7,
          from: { dev: srv.d.key, anchor: `usb:${l.port}`, edge: 'bottom' },
          to: { dev: sh.d.key, anchor: ['Mfg', 'USB', 'USB-B'].flatMap(n => [`I/O ${mod}:${n}`, `${mod}:${n}`]), edge: 'top' },
          tip: <TipBody title={`USB${l.port} → ${usbTarget(l.to)}`} sub={l.note} health="ok" healthLabel={t('ok')} />,
        })
      }
    }
  }
  for (const sh of shList) if (!used.has(sh.d.key)) blocks.push(shelfBlock(sh, NO_SAS))

  return <CableLayer cables={cables} hover={hover}><div className="space-y-5">{blocks}</div></CableLayer>
}
