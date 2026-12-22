'use client'
// Live state of rack devices for the template drawing (Face, the "Detailed" view): the same data and the same
// tooltips as the scheme view, keyed by the anchors of Face (bay:3, nic:1, PSU 1, Fan 2, I/O A:1, sas:A…).
// Keys follow the element types, not a model, so every template gets its data: any server with nic/psu/bays,
// any shelf with io/fan/psu, any switch with nic/sfp.
import type { ReactNode } from 'react'
import type { useTranslations } from 'next-intl'
import { roleKey } from '@/lib/disk-role'
import type { FaceState, Health as FaceHealth } from '@/components/hw/Face'
import type { rackOfKind } from '@/lib/devices'
import type { HwBay, HwNic, HwSas, HwServer, HwShelf, HwSwitch } from '@/lib/collect/collectors/hardware'
import { socketsOf, socketStates, isDual, socketOf, type SaidPort } from '@/lib/switchFace'
import { type Health, type Hover, DiskTip, diskHealth, ROLE_COLOR, Row, TipBody, fmtRate, sinceShort } from './HardwareRackParts'
import { SwitchPortTip } from './RackSwitch'

type T = ReturnType<typeof useTranslations>
type ServerEntry = ReturnType<typeof rackOfKind<'server'>>[number]
type ShelfEntry = ReturnType<typeof rackOfKind<'shelf'>>[number]
type SwitchEntry = ReturnType<typeof rackOfKind<'switch'>>[number]
type Side = 'front' | 'rear'

const faceH = (h: Health): FaceHealth => (h === 'unknown' ? 'empty' : h)
/** the fastest speed a port can do, Mbit/s, from its caption: "10/100" → 100, "1 GbE" → 1000, "10 GbE" → 10000 */
export function portCap(text: string | undefined): number {
  const g = text?.match(/(\d+(?:\.\d+)?)\s*G/i)
  if (g) return parseFloat(g[1]) * 1000
  const nums = (text?.match(/\d+/g) ?? []).map(Number)
  return nums.length ? Math.max(...nums) : 1000
}
const sasHealth = (p: HwSas['ports'][number]): Health => (p.lanesUp === 0 ? (p.lostSince ? 'bad' : 'unknown') : p.lanesUp < p.lanes ? 'warn' : 'ok')

/** bays of a server or shelf: LED, role stripe, activity, rebuild and the full disk tooltip */
export function liveBays(bays: HwBay[], t: T, shared: boolean, tips: Record<string, ReactNode>): FaceState['bays'] {
  const out: NonNullable<FaceState['bays']> = {}
  for (const b of bays) {
    const d = b.disk
    if (!d) {
      out[b.bay] = { h: 'empty' }
      tips[`bay:${b.bay}`] = <TipBody title={t('bayEmpty', { n: b.bay })} health="empty" healthLabel={t('empty')} />
      continue
    }
    out[b.bay] = { h: diskHealth(d) as FaceHealth, color: ROLE_COLOR[roleKey(d.role)], activity: d.iops, rebuild: d.raidState === 'rebuild' ? d.rebuildPct ?? 0 : null }
    tips[`bay:${b.bay}`] = <DiskTip d={d} t={t} shared={shared} />
  }
  return out
}

export function NicTip({ n, chip, uplink, t }: { n: HwNic; chip?: string; uplink?: { sw: string; port: number }; t: T }) {
  return (
    <TipBody title={`${n.label} · ${n.dev}`} sub={chip} health={n.up ? 'ok' : n.lostSince ? 'bad' : 'empty'} healthLabel={n.up ? t('ok') : n.lostSince ? t('linkLost', { v: sinceShort(n.lostSince) }) : t('noLink')}>
      {n.up && n.speedMbps !== null && <Row k={t('speed')} v={t('mbit', { v: n.speedMbps })} />}
      {n.up && <Row k={t('traffic')} v={`↓ ${fmtRate(n.rxBps)} · ↑ ${fmtRate(n.txBps)}`} tone="text-accent" />}
      {n.up && uplink && <Row k={t('connected')} v={`${uplink.sw} · ${t('swPort', { n: uplink.port })}`} />}
      {n.mac && <div className="text-xs text-text-muted pt-1 font-mono">{n.mac}</div>}
    </TipBody>
  )
}

export interface ServerCtx {
  entry: ServerEntry
  uplink?: { sw: string; port: number }
  usbTarget: (to: string) => string
}

export function liveServer(srv: HwServer, ctx: ServerCtx, side: Side, t: T, hover: Hover): FaceState {
  const tpl = ctx.entry.tpl
  const tips: Record<string, ReactNode> = {}
  // a video or serial port has nobody who watches it: the drawing says so instead of calling it empty
  const silent = (title: string) => <TipBody title={title} sub={t('noReport')} health="unknown" healthLabel={t('unknown')} />
  const st: FaceState = { tips, hover, ports: {}, parts: {} }
  const ports = st.ports!, parts = st.parts!
  const powerH: FaceHealth = srv.powerOn === false ? 'bad' : 'ok'
  parts.power = { h: powerH }
  tips['button:power'] = <TipBody title={t('power')} health={powerH} healthLabel={t(srv.powerOn === false ? 'off' : 'on')} />

  if (side === 'front') {
    st.bays = liveBays(srv.bays, t, true, tips)
    const ambientH: Health = (srv.ambientC ?? 0) >= 32 ? 'bad' : (srv.ambientC ?? 0) >= 27 ? 'warn' : 'ok'
    st.lcd = { left: `${srv.watts ?? '--'} W`, right: `${srv.ambientC ?? '--'} °C`, warn: ambientH !== 'ok' }
    tips.panel = (
      <TipBody title={t('lcd')} sub={t('lcdSub')} health={ambientH} healthLabel={t(ambientH)}>
        <Row k={t('draw')} v={srv.watts === null ? '—' : `${srv.watts} W`} />
        <Row k={t('ambient')} v={srv.ambientC === null ? '—' : `${srv.ambientC} °C`} />
        <Row k={t('cpu')} v={srv.cpuPct === null ? '—' : `${srv.cpuPct}%`} />
        <Row k={t('mem')} v={srv.memPct === null ? '—' : `${srv.memPct}%`} />
      </TipBody>
    )
    if (tpl.front.optical) tips.optical = <TipBody title={t('dvd')} sub={tpl.front.optical} health="unknown" healthLabel={t('unknown')} />
    for (let n = 1; n <= tpl.front.usb; n++) tips[`usb:${n}`] = silent(t('usbN', { n, total: tpl.front.usb }))
    tips.vga = silent(t('portVga'))
    return st
  }

  // ── rear ──
  srv.nics.forEach((n, i) => {
    const slow = n.up && n.speedMbps !== null && n.speedMbps > 0 && n.speedMbps < portCap(tpl.back.nics.chip)
    ports[`nic:${i + 1}`] = { up: n.up, lost: !n.up && !!n.lostSince, activity: n.rxBps + n.txBps, warn: slow }
    tips[`nic:${i + 1}`] = <NicTip n={n} chip={tpl.back.nics.chip} uplink={i === 0 || n.up ? ctx.uplink : undefined} t={t} />
  })
  ports.bmc = { up: srv.bmc ? srv.bmc.reachable : null, lost: srv.bmc ? !srv.bmc.reachable : false }
  tips.bmc = (
    <TipBody title={t('bmc', { name: tpl.back.bmc.name })} sub={srv.bmc ? [srv.bmc.ip, srv.bmc.nicMode].filter(Boolean).join(' · ') : undefined} health={srv.bmc?.reachable ? 'ok' : 'warn'} healthLabel={t(srv.bmc?.reachable ? 'online' : 'offline')}>
      <div className="text-xs text-text-muted">{t(srv.bmc?.reachable ? 'bmcUp' : 'bmcDown')}</div>
    </TipBody>
  )
  tips.serial = silent(t('portCom'))
  tips.vga = silent(t('portVga'))
  for (let n = 1; n <= tpl.back.usb; n++) {
    const l = ctx.entry.entry.usbLinks?.find(x => x.port === n)
    ports[`usb:${n}`] = { up: !!l }
    const usb = t('usbN', { n, total: tpl.back.usb })
    tips[`usb:${n}`] = l ? <TipBody title={`${usb} → ${ctx.usbTarget(l.to)}`} sub={l.note} health="ok" healthLabel={t('ok')} /> : silent(usb)
  }
  // expansion slots: the card from site.json → rack → cards; its SAS ports carry the live link of the HBA
  st.slots = {}
  for (const n of tpl.back.slots) {
    const label = `PCIe ${n}`
    const card = ctx.entry.entry.cards?.find(c => c.slot === n)
    if (!card) { tips[`slot:${label}`] = <TipBody title={t('slotEmpty', { n })} health="empty" healthLabel={t('empty')} />; continue }
    const sas = (card.sasPorts ?? 0) > 0 ? srv.sas.ports : []
    st.slots[label] = { name: card.name, ports: sas.map(p => ({ name: p.port, h: sasHealth(p) })) }
    tips[`slot:${label}`] = <TipBody title={`${label} · ${card.name}`} sub={sas.length ? t('hbaDetail') : undefined} health="ok" healthLabel={t('ok')} />
    for (const p of sas) {
      const h = sasHealth(p)
      tips[`sas:${p.port}`] = (
        <TipBody title={t('hbaPort', { name: card.name, port: p.port })} sub={t('hbaDetail')} health={h} healthLabel={t(h === 'unknown' ? 'notConnected' : h)}>
          <Row k="" v={p.lanesUp ? t('sasLanes', { up: p.lanesUp, total: p.lanes, gbit: p.gbit }) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('sasDown')} />
        </TipBody>
      )
    }
  }
  for (const p of srv.psus) {
    const h: FaceHealth = p.watts > 5 ? 'ok' : 'bad'
    parts[`PSU ${p.n}`] = { h, value: `${p.watts} W` }
    tips[`psu:PSU ${p.n}`] = (
      <TipBody title={t('psuN', { n: p.n })} sub={tpl.back.psus.spec} health={h} healthLabel={t(h)}>
        <Row k="" v={t('psuDetail', { v: p.volts.toFixed(0), a: p.amps.toFixed(2), w: p.watts })} />
      </TipBody>
    )
  }
  return st
}

export interface ShelfCtx { entry: ShelfEntry; sas: HwSas; server?: ServerEntry }

export function liveShelf(sh: HwShelf, ctx: ShelfCtx, side: Side, t: T, hover: Hover): FaceState {
  const tips: Record<string, ReactNode> = {}
  const st: FaceState = { tips, hover, ports: {}, parts: {} }
  const ports = st.ports!, parts = st.parts!
  if (side === 'front') { st.bays = liveBays(sh.bays, t, false, tips); return st }

  for (const f of sh.fans) {
    const h: FaceHealth = f.ok ? 'ok' : 'bad'
    parts[`Fan ${f.fan}`] = { h, rpm: f.ok ? f.rpm : 0, value: f.rpm === null ? '—' : t('rpm', { v: f.rpm.toLocaleString() }) }
    tips[`fan:Fan ${f.fan}`] = <TipBody title={t('shelfFan', { n: f.fan })} health={h} healthLabel={t(h)}>{f.rpm !== null && <Row k="RPM" v={t('rpm', { v: f.rpm.toLocaleString() })} />}</TipBody>
  }
  for (const p of sh.psus) {
    const h: FaceHealth = p.ok ? 'ok' : 'bad'
    parts[`PSU ${p.psu}`] = { h, value: p.ok ? 'OK' : 'FAIL' }
    tips[`psu:PSU ${p.psu}`] = <TipBody title={t('shelfPsu', { n: p.psu })} health={h} healthLabel={t(h)} />
  }
  const serverTitle = ctx.server?.title ?? ''
  sh.ioModules.forEach((m, mi) => {
    // the HBA port the module is really attached to; if the module does not answer — the port with the same letter
    const port = ctx.sas.ports.find(p => p.port === m.hbaPort) ?? ctx.sas.ports.find(p => p.port === m.module) ?? ctx.sas.ports[mi]
    const linked = m.present && (port?.lanesUp ?? 0) > 0
    const lostAt = m.lostSince ?? port?.lostSince ?? null
    const p1Lost = !linked && !!lostAt
    const usb = ctx.server?.entry.usbLinks?.find(x => x.to === ctx.entry.entry.device && (x.module ?? sh.ioModules[0]?.module) === m.module)
    const mh: Health = m.present ? (m.ok ? 'ok' : 'bad') : m.lostSince ? 'bad' : 'unknown'
    const p1Tip = port && <Row k="P1" v={linked ? `${serverTitle} · ${port.port} · ${t('sasLanes', { up: port.lanesUp, total: port.lanes, gbit: port.gbit })}` : p1Lost ? t('linkLost', { v: sinceShort(lostAt as number) }) : t('sasDown')} tone={linked ? undefined : p1Lost ? 'text-red-400' : 'text-text-muted'} />
    const usbRow = <Row k="USB-B" v={usb ? `${serverTitle} · USB${usb.port}` : t('empty')} tone={usb ? undefined : 'text-text-muted'} />
    const modTip = (
      <TipBody title={t('ioModule', { m: m.module })} sub={t('ioModuleDetail', { m: m.module })} health={mh} healthLabel={t(mh === 'unknown' ? 'notConnected' : mh)}>
        {!m.present && <Row k="" v={m.lostSince ? t('linkLost', { v: sinceShort(m.lostSince) }) : t('noAnswer')} tone={m.lostSince ? 'text-red-400' : 'text-text-muted'} />}
        {p1Tip}
        <Row k="P2" v={t('empty')} tone="text-text-muted" />
        {usbRow}
      </TipBody>
    )
    // templates name the module "I/O A" (drawn) or "A" (standard layout), its ports "1/2" or "P1/P2"
    for (const label of [`I/O ${m.module}`, m.module]) {
      parts[label] = { h: faceH(mh) }
      st.codes = { ...st.codes, [label]: m.present && m.ok ? null : m.present ? 'E' : undefined }
      tips[`io:${label}`] = modTip
      for (const [n, i] of [['1', 0], ['P1', 0], ['DP-1', 0], ['IN', 0], ['2', 1], ['P2', 1], ['DP-2', 1], ['OUT', 1]] as const) {
        ports[`${label}:${n}`] = i === 0 ? { up: linked, lost: p1Lost, warn: linked && !!port && port.lanesUp < port.lanes } : { up: false }
        tips[`${label}:${n}`] = <TipBody title={`${t('ioModule', { m: m.module })} · ${n}`} health={i === 0 ? (linked ? 'ok' : p1Lost ? 'bad' : 'empty') : 'empty'} healthLabel={i === 0 && linked ? t('ok') : t(p1Lost && i === 0 ? 'bad' : 'empty')}>{i === 0 ? p1Tip : <Row k="P2" v={t('empty')} tone="text-text-muted" />}</TipBody>
      }
      for (const u of ['Mfg', 'USB', 'USB-B']) {
        ports[`${label}:${u}`] = { up: !!usb }
        tips[`${label}:${u}`] = <TipBody title={`${t('ioModule', { m: m.module })} · ${u}`} health={usb ? 'ok' : 'empty'} healthLabel={t(usb ? 'ok' : 'empty')}>{usbRow}</TipBody>
      }
      tips[`${label}:usb`] = <TipBody title={`${t('ioModule', { m: m.module })} · USB-B`} health={usb ? 'ok' : 'empty'} healthLabel={t(usb ? 'ok' : 'empty')}>{usbRow}</TipBody>
    }
  })
  return st
}

export function liveSwitch(sw: HwSwitch, entry: SwitchEntry, peerName: (p: string) => string, hover: Hover): FaceState {
  const tips: Record<string, ReactNode> = {}
  const sockets = socketsOf(entry.tpl)
  const said: { n: number; port: SaidPort }[] = []
  for (const p of sw.ports) {
    const cap = portCap(entry.tpl.uplinks.ports.includes(p.port) ? entry.tpl.uplinks.label : entry.tpl.ports.label)
    const live = { up: p.up, lost: !p.up && !!p.lostSince, activity: p.rxBps + p.txBps, warn: p.errors > 0 || (p.up && p.speedMbps > 0 && p.speedMbps < cap) }
    const tip = <SwitchPortTip p={p} tpl={entry.tpl} peerName={peerName} />
    said.push({ n: p.port, port: live })
    tips[socketOf(p.port, undefined, sockets)] = tip
    if (isDual(p.port, sockets)) tips[`sfp:${p.port}`] = tip
  }
  return { ports: socketStates(said, sockets), tips, hover }
}
