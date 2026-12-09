'use client'

// Physical hardware diagram on /infrastructure: switch, server (front/rear), disk shelf (front/rear).
// HOW a model looks (number and layout of bays, ports, slots) — a template from src/devices/templates;
// WHAT is installed on the site and which template to draw it with — site.json → rack (see lib/devices.ts).
// There may be several devices of each kind (rack is a list); data — the normal.hardware collector. Everything is "live": LEDs blink
// with real traffic/IOPS, fans spin by RPM. Hovering an element → tooltip. Labels come from the dictionary.

import Link from 'next/link'
import { Segmented } from '@/components/dashboard/RangeContext'
import { useCallback, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Globe, Router, Wifi, Fan, Thermometer, Disc3, Usb, MonitorSmartphone, Power } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import { useInventory } from '@/hooks/useInventory'
import { rackOfKind } from '@/lib/devices'
import DataStatus from '@/components/DataStatus'
import ScaleToFit from '@/components/ScaleToFit'
import RackSwitch from './RackSwitch'
import LiveFace, { faceStateServer, faceStateShelf, faceStateSwitch, hasFace } from './LiveFace'
import { ShelfIoModules, ServerRear } from './RackRear'
import { GrafanaLink } from '@/components/dashboard/SectionHeader'
import type { HardwareSnapshot, HwNic, HwShelf, HwSas } from '@/lib/collect/collectors/hardware'
import { Health, Hover, HEALTH_TEXT, HEALTH_DOT, CHASSIS, EAR, ROLE_COLOR, fmtRate, spinStyle, TipStore, createTipStore, RackTooltip, Row, TipBody, Bay, Tag, PanelLabel, Psu, DevHeader, Chip, SAS_DX, SHELF_H, HBA_X, IO_PORT_X, EMPTY_SERVER, sinceShort, slotsOf, EMPTY_SHELF } from './HardwareRackParts'

export default function HardwareRack() {
  const t = useTranslations('infrastructure.hw')
  const tu = useTranslations('ui')
  const status = useAggEntry<HardwareSnapshot>('normal.hardware')
  const hw = status.data && 'servers' in status.data && 'switches' in status.data && 'peerNames' in status.data ? status.data : null
  const [view, setView] = useState<'front' | 'back'>('front')
  // detailed — every device drawn from its template like the real panel (LiveFace); scheme — the classic diagram with SAS cables
  const [style, setStyleState] = useState<'detail' | 'scheme'>(() => { try { return (localStorage.getItem('hw-style') as 'detail' | 'scheme') || 'detail' } catch { return 'detail' } })
  const setStyle = (v: 'detail' | 'scheme') => { setStyleState(v); try { localStorage.setItem('hw-style', v) } catch { /* private window */ } }
  const inv = useInventory()

  // The tooltip position lives in its own small store, read only by <RackTooltip>: a mouse move re-renders
  // the tooltip, not the whole rack.
  const [tips] = useState<TipStore>(createTipStore)
  const hover: Hover = useCallback((node: ReactNode) => {
    const place = (e: MouseEvent) => tips.set({ x: e.clientX, y: e.clientY, node })
    return { onMouseEnter: place, onMouseMove: place, onMouseLeave: () => tips.set(null) }
  }, [tips])

  if (!hw || !inv) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
          <span className="ml-auto"><DataStatus status={status} compact /></span>
        </div>
        {/* "loading" only while the first snapshot is on its way: a site with no rack described would
            otherwise spin for ever, which reads as a broken page rather than an empty one */}
        <div className="text-xs text-text-muted py-10 text-center max-w-md mx-auto">
          {status.loading ? t('loading') : t('none')}
        </div>
      </div>
    )
  }

  const { net } = hw
  // the switch and the shelf are drawn only if their modules are enabled (site.json → modules)
  const modOn = (m: string) => inv.modules?.[m] !== false
  const peerName = (p: string) => hw.peerNames[p] ?? p
  const bayGrid = (b: { cols: number; rows: number }): CSSProperties => ({ gridTemplateRows: `repeat(${b.rows}, minmax(0, 1fr))`, gridTemplateColumns: `repeat(${b.cols}, minmax(0, 1fr))` })

  // ── what is installed (site.json → rack) + collector data by the device key ──
  const swList = modOn('switch')
    ? rackOfKind(inv.rack, 'switch').flatMap(r => { const d = hw.switches.find(x => x.key === r.entry.device); return d ? [{ r, d }] : [] })
    : []
  const srvList = rackOfKind(inv.rack, 'server').flatMap(r => { const d = hw.servers.find(x => x.key === r.entry.device); return d ? [{ r, d }] : [] })
  const shList = modOn('enclosure')
    ? rackOfKind(inv.rack, 'shelf').flatMap(r => { const d = hw.shelves.find(x => x.key === r.entry.device); return d ? [{ r, d }] : [] })
    : []
  // the switch port where a given node is seen (by MAC from site.json → devices)
  const portOfPeer = (peer: string | null | undefined) => {
    if (!peer) return undefined
    for (const s of swList) { const port = s.d.ports.find(p => p.peers.includes(peer)); if (port) return { sw: s.d, port } }
    return undefined
  }
  const routerPort = portOfPeer(net.find(d => d.kind === 'router')?.id)?.port

  // a diagram "block": a server with its first shelf; other shelves of the server and shelves without a server — separate blocks
  interface Unit { id: string; server?: (typeof srvList)[number]; shelf?: (typeof shList)[number]; sas: HwSas }
  const NO_SAS: HwSas = { hba: '', ports: [], expanders: 0 }
  const units: Unit[] = []
  const usedShelves = new Set<string>()
  for (const srv of srvList) {
    const mine = shList.filter(x => x.d.attachedTo === srv.d.key)
    units.push({ id: `srv-${srv.d.key}`, server: srv, shelf: mine[0], sas: srv.d.sas })
    mine.forEach((x, i) => { usedShelves.add(x.d.key); if (i > 0) units.push({ id: `sh-${x.d.key}`, shelf: x, sas: srv.d.sas }) })
  }
  for (const x of shList) if (!usedShelves.has(x.d.key)) units.push({ id: `sh-${x.d.key}`, shelf: x, sas: NO_SAS })

  const renderUnit = (u: Unit) => {
    // srvD / shD — the block's server and the block's shelf
    const srvR = u.server?.r, shR = u.shelf?.r
    const srvT = srvR?.tpl, shT = shR?.tpl
    const srvD = u.server?.d ?? EMPTY_SERVER
    const shD = u.shelf?.d ?? EMPTY_SHELF
    const sas = u.sas
    const pool = shD.pool
    const poolOk = pool.state === 'online'
    const hbaCard = srvR?.entry.cards?.find(c => (c.sasPorts ?? 0) > 0)
    const usbLink = (n: number) => srvR?.entry.usbLinks?.find(x => x.port === n)
    const upl = srvR ? portOfPeer(srvR.entry.device in hw.peerNames ? srvR.entry.device : hw.hostPeer) : undefined
    const uplink = upl?.port
    const sw = upl?.sw ?? { name: '' }

  const nicTip = (n: HwNic) => (
      <TipBody title={`${n.label} · ${n.dev}`} sub={srvT?.back.nics.chip} health={n.up ? 'ok' : n.lostSince ? 'bad' : 'empty'} healthLabel={n.up ? t('ok') : n.lostSince ? t('linkLost', { v: sinceShort(n.lostSince) }) : t('noLink')}>
        {n.up && n.speedMbps !== null && <Row k={t('speed')} v={t('mbit', { v: n.speedMbps })} />}
        {n.up && <Row k={t('traffic')} v={`↓ ${fmtRate(n.rxBps)} · ↑ ${fmtRate(n.txBps)}`} tone="text-accent" />}
        {n.up && uplink && <Row k={t('connected')} v={`${sw.name} · ${t('swPort', { n: uplink.port })}`} />}
        {n.mac && <div className="text-xs text-text-muted pt-1 font-mono">{n.mac}</div>}
      </TipBody>
    )


    const ambientH: Health = (srvD.ambientC ?? 0) >= 32 ? 'bad' : (srvD.ambientC ?? 0) >= 27 ? 'warn' : 'ok'
    const shelfTempH: Health = (shD.maxTempC ?? 0) >= 60 ? 'bad' : (shD.maxTempC ?? 0) >= 50 ? 'warn' : 'ok'

    // shelf values — in the caption above the chassis (shared by the front and rear views)
    // RAID volume state — in the caption above the server
    const rebuilding = srvD.bays.find(b => b.disk?.raidState === 'rebuild')?.disk
    // only a volume that is not optimal gets a chip — a healthy RAID needs no caption
    const raidChips = srvD.raid.filter(v => v.state !== 'optimal' || rebuilding).map(v => (
      <Chip key={v.vd} tone={v.state === 'optimal' ? 'text-accent' : v.state === 'offline' ? 'text-red-400' : 'text-yellow-400'}>
        {t('raidLabel', { level: v.level })}: {t.has(`raidVd.${v.state}`) ? t(`raidVd.${v.state}`) : v.state}{rebuilding ? ` · ${t('raidRebuild', { p: rebuilding.rebuildPct ?? 0 })}` : ''}
      </Chip>
    ))
    const shelfBays = shT ? slotsOf(shT.front.bays, shD.bays) : shD.bays

    const shelfChips = (
      <>
        <Chip tone={poolOk ? 'text-accent' : 'text-red-400'}>{t('pool')}: {(pool.state ?? '?').toUpperCase()}</Chip>
        <span {...hover(<TipBody title={t('temps')} health={shelfTempH} healthLabel={t(shelfTempH)}>
          {shD.temps.map(s => <Row key={s.sensor} k={s.sensor.replace(/\[(\d+)\]/g, ' $1').replace(/-/g, ' ')} v={`${s.celsius} °C`} />)}
        </TipBody>)}>
          <Chip tone={HEALTH_TEXT[shelfTempH]}><Thermometer size={10} />{t('maxTemp')} {shD.maxTempC ?? '—'} °C</Chip>
        </span>
        </>
    )

    // shelf fan module: a square "window", a two-line caption with a fixed font size
    const fanBox = (f: HwShelf['fans'][number] | undefined) => f && (
      <div key={f.fan}
        {...hover(<TipBody title={t('shelfFan', { n: f.fan })} health={f.ok ? 'ok' : 'bad'} healthLabel={t(f.ok ? 'ok' : 'bad')}>
          {f.rpm !== null && <Row k="RPM" v={t('rpm', { v: f.rpm.toLocaleString() })} />}
        </TipBody>)}
        className={`w-[150px] shrink-0 self-stretch rounded-[3px] border ${f.ok ? 'border-hw-border' : 'border-red-400/70'} bg-hw-panel flex flex-col items-center justify-center gap-3 cursor-default hover:border-accent/60 transition-colors`}>
        <div className="h-[110px] w-[110px] rounded-[4px] border border-hw-edge flex items-center justify-center" style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--hw-edge-dim)) 1.2px, transparent 1.5px)', backgroundSize: '7px 7px' }}>
          <Fan size={60} className={`hw-fan ${f.ok ? 'text-accent/80' : 'text-red-400'}`} style={f.rpm ? spinStyle(f.rpm) : { animation: 'none' }} />
        </div>
        <div className="text-center font-mono text-xs leading-tight whitespace-nowrap">
          <div className="text-text-primary">{t('shelfFan', { n: f.fan })}</div>
          <div className="text-text-muted text-xs">{f.rpm === null ? '—' : t('rpm', { v: f.rpm.toLocaleString() })}</div>
        </div>
      </div>
    )

    return (
      <div key={u.id} className="mb-5">
      {srvT && (
        <div className="relative">
          {/* line from the switch to the server chassis — unbroken */}
          {swList.length > 0 && u.id === units[0]?.id && (
            <span className="absolute left-1/2 -top-2 bottom-0 w-[2px] -translate-x-1/2 hw-link"
              style={{ backgroundSize: '2px 10px', backgroundImage: 'linear-gradient(180deg, rgb(var(--accent) / 0.9) 50%, transparent 50%)' }} />
          )}
          <div className="pt-4"><DevHeader name={srvR?.title ?? ''} side={t(view)}>{raidChips}</DevHeader></div>
        </div>
      )}

      {view === 'front' ? (
        <>
          {srvT && (<>
          {/* ── server front: the control panel with the LCD on the left and a thin DVD below it, then 6 bays across ── */}
          <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`} style={{ minHeight: 2 * 36 + 4 + 14 }}>
            <div className={EAR}>
              <span {...hover(<TipBody title={t('power')} health={srvD.powerOn === false ? 'bad' : 'ok'} healthLabel={t(srvD.powerOn === false ? 'off' : 'on')} />)}
                className="cursor-default"><Power size={11} className={srvD.powerOn === false ? 'text-text-muted' : 'text-accent'} /></span>
              <span className="h-1.5 w-1.5 rounded-full bg-black/60" />
            </div>
            <div className="shrink-0 w-[250px] flex flex-col gap-[4px]">
              <div className="flex-1 rounded-xs bg-hw-deep border border-hw-edge-dim px-1.5 flex items-center gap-2">
                <span className="flex gap-1 text-text-muted text-xs">
                  {Array.from({ length: srvT.front.usb }, (_, i) => i + 1).map(n => <span key={n} {...hover(<TipBody title={t('usbN', { n, total: srvT.front.usb })} health="empty" healthLabel={t('empty')} />)} className="cursor-default rounded-[2px] border border-hw-edge bg-black/50 p-[2px]"><Usb size={10} /></span>)}
                </span>
                <span {...hover(<TipBody title="VGA" health="empty" healthLabel={t('empty')} />)} className="cursor-default text-text-muted text-xs"><MonitorSmartphone size={10} /></span>
                {/* LCD — like on a real server: power draw and inlet temperature */}
                <div
                  {...hover(<TipBody title={t('lcd')} sub={t('lcdSub')} health={ambientH} healthLabel={t(ambientH)}>
                    <Row k={t('draw')} v={srvD.watts === null ? '—' : `${srvD.watts} W`} />
                    <Row k={t('ambient')} v={srvD.ambientC === null ? '—' : `${srvD.ambientC} °C`} />
                    <Row k={t('cpu')} v={srvD.cpuPct === null ? '—' : `${srvD.cpuPct}%`} />
                    <Row k={t('mem')} v={srvD.memPct === null ? '—' : `${srvD.memPct}%`} />
                  </TipBody>)}
                  className={`flex-1 rounded-[2px] px-2.5 py-[7px] font-mono text-[13px] leading-none flex justify-between cursor-default border ${ambientH === 'ok' ? 'bg-hw-lcd-bg border-hw-lcd-border text-hw-lcd-text' : 'bg-hw-lcd-warn-bg border-hw-lcd-warn-border text-hw-lcd-warn-text'}`}
                  style={{ textShadow: '0 0 6px currentColor' }}
                >
                  <span>{srvD.watts === null ? '--' : srvD.watts} W</span>
                  <span>{srvD.ambientC === null ? '--' : srvD.ambientC} °C</span>
                </div>
              </div>
              {srvT.front.optical && <div {...hover(<TipBody title={t('dvd')} sub={srvT.front.optical} health="ok" healthLabel={t('ok')} />)}
                className="h-[12px] rounded-[2px] border border-hw-edge bg-hw-deep flex items-center px-1.5 gap-1 cursor-default">
                <Disc3 size={8} className="text-text-muted text-xs" /><span className="h-[2px] flex-1 bg-black/60 rounded-sm" />
              </div>}
            </div>
            {/* bays from the template, numbered by column (0/1, 2/3, 4/5) */}
            <div className="flex-1 min-w-0 grid grid-flow-col gap-[4px]" style={bayGrid(srvT.front.bays)}>
              {slotsOf(srvT.front.bays, srvD.bays).map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical={false} shared />)}
            </div>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>

          {/* inside: the fan modules (each with 2 rotors A/B) stand in a row behind the drive cage */}
          {srvT.front.fanModules > 0 && <div className="mx-7 mt-1.5 rounded-sm border border-dashed border-border/60 bg-black/20 px-2 py-1.5 flex items-center gap-3">
            <PanelLabel>{t('inside')}</PanelLabel>
            <div className="flex-1 grid gap-2" style={{ gridTemplateColumns: `repeat(${srvT.front.fanModules}, minmax(0, 1fr))` }}>
              {Array.from({ length: srvT.front.fanModules }, (_, m) => m).map(m => (
                <div key={m} className="flex items-center justify-center gap-1 rounded-sm bg-hw-panel border border-hw-edge-dim py-1">
                  {srvD.fans.filter(f => f.name.startsWith(String(m + 1))).map(f => (
                    <span key={f.name}
                      {...hover(<TipBody title={t('fan', { n: f.name })} health={f.ok ? 'ok' : 'bad'} healthLabel={t(f.ok ? 'ok' : 'bad')}>
                        <Row k="RPM" v={t('rpm', { v: f.rpm.toLocaleString() })} />
                      </TipBody>)}
                      className="cursor-default">
                      <Fan size={16} className={`hw-fan ${f.ok ? (f.rpm > 9000 ? 'text-yellow-400' : 'text-accent/80') : 'text-red-400'}`} style={f.rpm > 0 ? spinStyle(f.rpm) : { animation: 'none' }} />
                    </span>
                  ))}
                  <span className="text-[8px] font-mono text-text-muted ml-0.5">{m + 1}</span>
                </div>
              ))}
            </div>
          </div>}
          </>)}

          <div className="h-5" />

          {/* ── shelf front: columns of bays, disks lie horizontally ── */}
          {shT && (<>
          <DevHeader name={shR?.title ?? ''} side={t('front')} />
          <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
            <div className={EAR}>
              <span {...hover(<TipBody title={t('shelfHealth')} health={poolOk ? 'ok' : 'bad'} healthLabel={t(poolOk ? 'ok' : 'bad')}><Row k={t('pool')} v={(pool.state ?? '?').toUpperCase()} /></TipBody>)}
                className={`h-2 w-2 rounded-full cursor-default ${poolOk ? 'bg-accent' : 'bg-red-400 hw-led-fault'}`} />
              <span className="h-2 w-2 rounded-full bg-sky-500/30" />
            </div>
            {shT.front.bays.orientation === 'vertical' ? (
              <div className="flex-1 min-w-0 flex gap-[3px] rounded-xs border border-hw-edge-dim bg-black/40 p-1.5 overflow-x-auto">
                {shelfBays.map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical />)}
              </div>
            ) : (
              <div className="flex-1 min-w-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${shT.front.bays.cols}, minmax(0, 1fr))` }}>
                {Array.from({ length: shT.front.bays.cols }, (_, col) => (
                  <div key={col} className="flex flex-col gap-[3px] rounded-xs border border-hw-edge-dim bg-black/40 p-1">
                    {shelfBays.slice(col * shT.front.bays.rows, (col + 1) * shT.front.bays.rows).map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical={false} />)}
                  </div>
                ))}
              </div>
            )}
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-7 pt-1.5">
            {(['raidz', 'special', 'l2arc', 'system'] as const).map(k => (
              <span key={k} className="flex items-center gap-1.5 text-[0.625rem] text-text-muted"><span className="h-[5px] w-3 rounded-xs" style={{ background: ROLE_COLOR[k] }} />{t(`role.${k}`)}</span>
            ))}
          </div>
          </>)}
        </>
      ) : (
        <>
          {/* ── server rear: a slot above BMC/serial/VGA, a slot above USB and network ports, PSUs on the right (layout — from the template) ── */}
          {srvT && <ServerRear tpl={srvT} srv={srvD} hover={hover} cards={srvR?.entry.cards} sas={sas} usbLink={usbLink} nicTip={nicTip}
            usbTarget={(to) => hw.peerNames[to] ?? shList.find(x => x.d.key === to)?.r.title ?? to} />}

          {shT && (<>
          {/* ── SAS cables and the shelf caption. Coordinates are in "design" pixels: the diagram is always 1180 wide (ScaleToFit),
              the HBA ports sit at the centre of the second column ±SAS_DX, the P1 ports of the I/O modules are stacked at the right edge of the module block. ── */}
          <div className="relative">
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1180 100" preserveAspectRatio="none" style={{ pointerEvents: 'none' }}>
              {sas.ports.map((p, i) => {
                const up = p.lanesUp > 0
                const h: Health = p.lanesUp === 0 ? (p.lostSince ? 'bad' : 'unknown') : p.lanesUp < p.lanes ? 'warn' : 'ok'
                // a cable that has been gone for a long time is not drawn; a recently lost one is a red dashed line
                if (h === 'unknown') return null
                const color = !up ? 'rgb(var(--c-bad))' : p.lanesUp === p.lanes ? 'rgb(var(--hw-sas))' : 'rgb(var(--c-warn))'
                const mod = shD.ioModules.find(m => m.hbaPort === p.port)?.module ?? shD.ioModules.find(m => m.module === p.port)?.module ?? shD.ioModules[i]?.module ?? p.port
                const x0 = HBA_X + (i === 0 ? -SAS_DX : SAS_DX)
                const x1 = IO_PORT_X + (i === 0 ? -4 : 4)
                const d = `M ${x0} 0 C ${x0} 55, ${x1} 45, ${x1} 100`
                return (
                  <g key={p.port}>
                    <path d={d} fill="none" stroke={color} strokeWidth="1.2" strokeDasharray="4 5" opacity={up ? 0.45 : 0.8} vectorEffect="non-scaling-stroke" />
                    {/* a wide invisible line so the cable is easy to hit with the mouse */}
                    <path d={d} fill="none" stroke="transparent" strokeWidth="14" vectorEffect="non-scaling-stroke" style={{ pointerEvents: 'stroke', cursor: 'default' }}
                      {...hover(<TipBody title={`SAS ${p.port} · ${p.lanesUp ? `${p.lanesUp}×${p.gbit}G` : '—'}`} sub={`${srvR?.title ?? ''} · ${hbaCard?.name ?? sas.hba} · ${p.port}  →  ${shR?.title ?? ''} · ${t('ioModule', { m: mod })} · P1`} health={h} healthLabel={t(h)}>
                        <Row k="" v={p.lanesUp ? t('sasLanes', { up: p.lanesUp, total: p.lanes, gbit: p.gbit }) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('sasDown')} />
                        <div className="text-xs text-text-muted pt-1">{t('sasNote')}</div>
                      </TipBody>)} />
                  </g>
                )
              })}
            </svg>
            <div className="h-9" />
            <DevHeader name={shR?.title ?? ''} side={t('back')}>{shelfChips}</DevHeader>
          </div>

          {/* ── shelf rear: fan | I/O modules A above B (ports stacked on the right) | fan | two PSUs one above the other ── */}
          <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
            <div className="flex-1 flex items-stretch gap-2" style={{ minHeight: SHELF_H }}>
              {fanBox(shD.fans[0])}
              <ShelfIoModules shelf={shD} sas={sas} server={srvR} shelfEntry={shR} hover={hover} />
              {fanBox(shD.fans[1])}
              <div className="w-[230px] shrink-0 flex flex-col gap-1.5">
                {shD.psus.map(p => <Psu key={p.psu} title={t('shelfPsu', { n: p.psu })} health={p.ok ? 'ok' : 'bad'} value={p.ok ? 'OK' : 'FAIL'} hover={hover}
                  tip={<TipBody title={t('shelfPsu', { n: p.psu })} health={p.ok ? 'ok' : 'bad'} healthLabel={t(p.ok ? 'ok' : 'bad')} />} />)}
              </div>
            </div>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>
          </>)}
        </>
      )}
      </div>
    )
  }

  return (
    <div className="bg-surface border border-border rounded-xl p-4 relative">
      <div className="flex flex-wrap items-center gap-2 mb-4">
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <Segmented options={[{ value: 'detail', label: t('styleDetail') }, { value: 'scheme', label: t('styleScheme') }]} value={style} onChange={(v: 'detail' | 'scheme') => setStyle(v)} />
          <Segmented options={[{ value: 'front', label: t('front') }, { value: 'back', label: t('back') }]} value={view} onChange={(v: 'front' | 'back') => setView(v)} />
          <Link href="/infrastructure/preview" className="text-xs text-accent hover:underline">{t('preview')}</Link>
          <DataStatus status={status} compact />
          <GrafanaLink dashboard="smart" label="SMART" />
          <GrafanaLink dashboard="ipmi" label={tu('sensors')} />
        </div>
      </div>

      <ScaleToFit width={1180} minScale={0.45}>
      {/* ── Internet → hub → router → switch ── */}
      <div className="flex items-center overflow-x-auto pb-2">
        <div className="flex items-center gap-1.5 shrink-0 rounded-lg border border-border/60 bg-background/30 px-2 py-1">
          <Globe size={12} className="text-secondary" />
          <span className="text-[0.6875rem] text-text-primary">{t('internet')}</span>
        </div>
        {net.filter(d => d.kind !== 'switch').map(d => {
          const h: Health = d.ok === null ? 'unknown' : d.ok ? 'ok' : 'bad'
          return (
            <div key={d.id} className="flex items-center shrink-0">
              <span className={`h-[2px] w-8 sm:w-12 ${d.ok === false ? 'bg-red-400/60' : 'hw-link'}`} />
              <div
                {...hover(
                  <TipBody title={d.name} sub={t(`netRole.${d.kind}`)} health={h} healthLabel={t(h === 'ok' ? 'online' : h === 'bad' ? 'offline' : 'unknown')}>
                    <Row k="IP" v={d.ip} />
                    {d.rttMs !== null && <Row k="ICMP" v={t('ping', { ms: d.rttMs })} />}
                  </TipBody>,
                )}
                className={`flex items-center gap-1.5 rounded-lg border px-2 py-1 bg-background/50 cursor-default transition-colors ${h === 'bad' ? 'border-red-400/60' : 'border-border/60 hover:border-accent/50'}`}
              >
                <span className={HEALTH_TEXT[h]}>{d.kind === 'router' ? <Router size={12} /> : <Wifi size={12} />}</span>
                <span className="text-[0.6875rem] text-text-primary whitespace-nowrap">{d.name}</span>
                <span className={`h-1.5 w-1.5 rounded-full ${HEALTH_DOT[h]} ${h === 'ok' ? 'hw-led-activity' : ''}`} style={{ animationDuration: '2.4s' }} />
              </div>
            </div>
          )
        })}
        <span className="h-[2px] w-8 sm:w-12 hw-link shrink-0" />
        {routerPort && <Tag>{t('toSwitchPort', { n: routerPort.port })}</Tag>}
      </div>

      {style === 'detail' ? (
        <div className="space-y-4">
          {swList.map(x => hasFace(x.r.tpl, view === 'front' ? 'front' : 'rear')
            ? <LiveFace key={x.d.key} tpl={x.r.tpl} side={view === 'front' ? 'front' : 'rear'} state={faceStateSwitch(x.d)} name={x.r.title} />
            : <RackSwitch key={x.d.key} entry={x.r} sw={x.d} net={net} hover={hover} peerName={peerName} />)}
          {srvList.map(x => <LiveFace key={x.d.key} tpl={x.r.tpl} side={view === 'front' ? 'front' : 'rear'} state={faceStateServer(x.d)} name={x.r.title} />)}
          {shList.map(x => <LiveFace key={x.d.key} tpl={x.r.tpl} side={view === 'front' ? 'front' : 'rear'} state={faceStateShelf(x.d)} name={x.r.title} />)}
        </div>
      ) : (<>
      {swList.map(x => <RackSwitch key={x.d.key} entry={x.r} sw={x.d} net={net} hover={hover} peerName={peerName} />)}

      {units.map(renderUnit)}
      </>)}
      </ScaleToFit>

      <RackTooltip store={tips} />
    </div>
  )
}
