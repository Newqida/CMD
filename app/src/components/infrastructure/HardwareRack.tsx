'use client'

// Physical hardware diagram on /infrastructure: switch, server (front/rear), disk shelf (front/rear).
// HOW a model looks (number and layout of bays, ports, slots) — a template from src/devices/templates;
// WHAT is installed on the site and which template to draw it with — site.json → rack (see lib/devices.ts).
// There may be several devices of each kind (rack is a list); data — the normal.hardware collector. Everything is "live": LEDs blink
// with real traffic/IOPS, fans spin by RPM. Hovering an element → tooltip. Labels come from the dictionary.

import { roleKey, type DiskRoleKey } from '@/lib/disk-role'
import { Segmented } from '@/components/dashboard/RangeContext'
import { useCallback, useState, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Globe, Router, Wifi, Fan, Thermometer, Disc3, Usb, MonitorSmartphone, Power } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import { useInventory } from '@/hooks/useInventory'
import { rackOfKind } from '@/lib/devices'
import DataStatus from '@/components/DataStatus'
import ScaleToFit from '@/components/ScaleToFit'
import { GrafanaLink } from '@/components/dashboard/SectionHeader'
import type { HardwareSnapshot, HwBay, HwDisk, HwSwitchPort, HwNic, HwServer, HwShelf, HwSas } from '@/lib/collect/collectors/hardware'

type Health = 'ok' | 'warn' | 'bad' | 'empty' | 'unknown'
type T = ReturnType<typeof useTranslations>
type Hover = (node: ReactNode) => { onMouseEnter: (e: MouseEvent) => void; onMouseMove: (e: MouseEvent) => void; onMouseLeave: () => void }

const HEALTH_TEXT: Record<Health, string> = {
  ok: 'text-accent', warn: 'text-yellow-400', bad: 'text-red-400', empty: 'text-text-muted', unknown: 'text-text-muted',
}
const HEALTH_DOT: Record<Health, string> = {
  ok: 'bg-accent', warn: 'bg-yellow-400', bad: 'bg-red-400', empty: 'bg-text-muted/30', unknown: 'bg-text-muted/50',
}
const CHASSIS = 'rounded-md border border-[#454d58] bg-gradient-to-b from-[#262c35] to-[#15191e] shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_2px_8px_rgba(0,0,0,0.35)]'
const EAR = 'w-5 shrink-0 self-stretch rounded-sm bg-gradient-to-b from-[#3a424d] to-[#232931] border border-[#4b5563] flex flex-col items-center justify-around py-1'

const ROLE_COLOR: Record<DiskRoleKey, string> = {
  raidz: '#38bdf8', mirror: '#60a5fa', stripe: '#22d3ee', special: '#c084fc', log: '#f472b6', l2arc: '#fb923c',
  spare: '#a3e635', dedup: '#facc15', system: '#34d399', unknown: '#8b949e',
}

function diskHealth(d: HwDisk): Health {
  if (d.raidState && !['online', 'rebuild', 'hotspare'].includes(d.raidState)) return 'bad'
  if (d.raidState === 'rebuild') return 'warn'
  if (!d.smartOk || !d.sesOk || (d.wearLeftPct !== null && d.wearLeftPct < 20) || (d.pending ?? 0) > 0) return 'bad'
  if ((d.uncorrectable ?? 0) > 0 || (d.reallocated ?? 0) > 0 || (d.wearLeftPct !== null && d.wearLeftPct < 50)) return 'warn'
  return 'ok'
}

function fmtBytes(b: number | null): string {
  if (b === null) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  let v = b
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}
const fmtRate = (bps: number) => `${fmtBytes(bps)}/s`

// activity → LED blink period; below the threshold it is steadily on
function blinkStyle(rate: number, idleBelow = 0.2): CSSProperties | undefined {
  if (rate < idleBelow) return undefined
  return { animationDuration: `${Math.min(1.6, Math.max(0.09, 1.2 / Math.sqrt(rate))).toFixed(2)}s` }
}
const spinStyle = (rpm: number): CSSProperties => ({ animationDuration: `${Math.min(4, Math.max(0.25, 3600 / Math.max(rpm, 1))).toFixed(2)}s` })

interface Tip { x: number; y: number; node: ReactNode }

function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-text-muted text-xs">{k}</span>
      <span className={`font-mono text-right ${tone ?? 'text-text-primary'}`}>{v}</span>
    </div>
  )
}

function TipBody({ title, sub, health, healthLabel, children }: {
  title: string; sub?: string; health: Health; healthLabel: string; children?: ReactNode
}) {
  return (
    <div className="min-w-[220px] max-w-[300px]">
      <div className="flex items-center gap-2">
        <span className={`h-2 w-2 rounded-full ${HEALTH_DOT[health]}`} />
        <span className="font-semibold text-text-primary">{title}</span>
        <span className={`ml-auto text-xs ${HEALTH_TEXT[health]}`}>{healthLabel}</span>
      </div>
      {sub && <div className="text-xs text-text-muted mt-0.5">{sub}</div>}
      {children && <div className="mt-2 space-y-0.5 text-xs">{children}</div>}
    </div>
  )
}

function DiskTip({ d, t, shared }: { d: HwDisk; t: T; shared?: boolean }) {
  const h = diskHealth(d)
  const cnt = (v: number | null, warn: number, bad: number) =>
    v === null ? undefined : v >= bad ? 'text-red-400' : v >= warn ? 'text-yellow-400' : undefined
  const busy = d.iops >= 0.2
  return (
    <TipBody title={`${t('bay', { n: d.bay })} · ${d.model}`} sub={t(`role.${roleKey(d.role)}`)} health={h} healthLabel={t(h)}>
      <Row k={t('size')} v={fmtBytes(d.capacityBytes)} />
      <Row k={t('smart')} v={d.smartOk ? 'OK' : 'FAIL'} tone={d.smartOk ? 'text-accent' : 'text-red-400'} />
      {d.wearLeftPct !== null && (
        <Row k={t('wear')} v={`${d.wearLeftPct}%`} tone={d.wearLeftPct < 20 ? 'text-red-400' : d.wearLeftPct < 50 ? 'text-yellow-400' : 'text-accent'} />
      )}
      {d.tempC !== null && <Row k={t('temp')} v={`${d.tempC} °C`} tone={cnt(d.tempC, 45, 55)} />}
      {d.powerOnHours !== null && <Row k={t('age')} v={t('years', { v: (d.powerOnHours / 8766).toFixed(1) })} />}
      {d.reallocated !== null && <Row k={t('realloc')} v={d.reallocated} tone={cnt(d.reallocated, 1, 100)} />}
      {(d.pending ?? 0) > 0 && <Row k={t('pending')} v={d.pending} tone="text-red-400" />}
      {d.uncorrectable !== null && <Row k={t('uncorr')} v={d.uncorrectable} tone={cnt(d.uncorrectable, 1, 50)} />}
      {(d.crc ?? 0) > 0 && <Row k={t('crc')} v={d.crc} tone="text-yellow-400" />}
      {d.raidState && <Row k="RAID" v={d.raidState === 'rebuild' ? t('raidRebuild', { p: d.rebuildPct ?? 0 }) : t.has(`raidPd.${d.raidState}`) ? t(`raidPd.${d.raidState}`) : d.raidState} tone={d.raidState === 'online' ? 'text-accent' : d.raidState === 'rebuild' ? 'text-yellow-400' : 'text-red-400'} />}
      <div className="border-t border-border/50 my-1" />
      <Row k={t('io')} v={busy ? `↓ ${fmtRate(d.readBps)} · ↑ ${fmtRate(d.writeBps)}` : t('idle')} tone={busy ? 'text-accent' : 'text-text-muted'} />
      {busy && <Row k="IOPS" v={t('iops', { v: d.iops.toFixed(d.iops < 10 ? 1 : 0) })} />}
      {shared && <div className="text-xs text-text-muted/80 pt-1">{t('sharedIo')}</div>}
      <div className="text-xs text-text-muted/60 pt-1 font-mono break-all">{d.serial} · {d.blockDevice}</div>
    </TipBody>
  )
}

// ── bay with a drive caddy ──
function Bay({ b, t, hover, vertical, shared }: { b: HwBay; t: T; hover: Hover; vertical: boolean; shared?: boolean }) {
  const d = b.disk
  const size = vertical ? 'h-[96px] flex-1 min-w-[18px]' : 'h-[36px] w-full'
  if (!d) {
    return (
      <div
        {...hover(<TipBody title={t('bayEmpty', { n: b.bay })} health="empty" healthLabel={t('empty')} />)}
        className={`${size} rounded-[2px] border border-[#2e353e] bg-[#0f1216] flex ${vertical ? 'items-end justify-center' : 'items-center pl-2'}`}
        style={{ backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 5px, rgba(255,255,255,0.025) 5px 6px)' }}
      >
        <span className={`text-[8px] font-mono text-text-muted/40 ${vertical ? 'pb-0.5' : ''}`}>{b.bay}</span>
      </div>
    )
  }
  const h = diskHealth(d)
  const led = h === 'bad' ? 'bg-red-400 hw-led-fault' : h === 'warn' ? 'bg-yellow-400' : 'bg-accent'
  const active = d.iops >= 0.2
  const ring = h === 'bad' ? 'border-red-400/70' : h === 'warn' ? 'border-yellow-400/60' : 'border-[#4b5563]'
  return (
    <div
      {...hover(<DiskTip d={d} t={t} shared={shared} />)}
      className={`${size} relative rounded-[2px] border ${ring} bg-gradient-to-b from-[#343c47] to-[#1c2128] cursor-default
        hover:brightness-125 hover:-translate-y-[1px] transition-all duration-150 overflow-hidden`}
    >
      <span className={vertical ? 'absolute left-0 right-0 bottom-0 h-[5px]' : 'absolute left-0 top-0 bottom-0 w-[5px]'} style={{ background: ROLE_COLOR[roleKey(d.role)] }} />
      <span className={`absolute ${vertical ? 'top-1 left-1/2 -translate-x-1/2 flex-col' : 'top-1/2 -translate-y-1/2 right-1.5'} flex gap-[3px]`}>
        <span className={`h-[5px] w-[5px] rounded-full ${led}`} />
        <span className={`h-[5px] w-[5px] rounded-full ${active ? 'bg-sky-300 hw-led-activity' : 'bg-sky-300/20'}`} style={active ? blinkStyle(d.iops) : undefined} />
      </span>
      <span
        className={`absolute ${vertical ? 'inset-x-[3px] top-[22px] bottom-[18px]' : 'inset-y-[5px] left-[22px] right-[22px]'} opacity-25`}
        style={{ backgroundImage: 'radial-gradient(circle, #8b949e 0.7px, transparent 0.9px)', backgroundSize: '4px 4px' }}
      />
      <span className={`absolute font-mono text-[8px] text-text-muted ${vertical ? 'bottom-[7px] left-1/2 -translate-x-1/2' : 'left-[9px] top-1/2 -translate-y-1/2'}`}>{b.bay}</span>
      {/* RAID rebuild: a yellow progress bar and percentage */}
      {d.raidState === 'rebuild' && <>
        <span className="absolute left-0 bottom-0 h-[3px] bg-yellow-400/80" style={{ width: `${d.rebuildPct ?? 0}%` }} />
        <span className="absolute right-[22px] top-1/2 -translate-y-1/2 font-mono text-xs text-yellow-300">{d.rebuildPct ?? 0}%</span>
      </>}
    </div>
  )
}

// ── RJ-45 / panel port ──
function Jack({ up, activity, label, tip, hover, wide, tone, big, lost }: {
  up: boolean | null; activity: number; label: string; tip: ReactNode; hover: Hover; wide?: boolean; tone?: string; big?: boolean; lost?: boolean
}) {
  const live = up === true && activity > 512
  const box = big ? (wide ? 'w-[42px] h-[28px]' : 'w-[32px] h-[28px]') : (wide ? 'w-[26px] h-[14px]' : 'w-[17px] h-[14px]')
  return (
    <div {...hover(tip)} className="flex flex-col items-center gap-[2px] cursor-default group">
      <div className={`${box} rounded-[2px] border relative
        ${up ? 'border-[#5b6470] bg-[#0b0d10]' : lost ? 'border-red-400/80 bg-[#0b0d10]' : 'border-[#2e353e] bg-[#0b0d10]/60'} group-hover:border-accent/70 transition-colors`}>
        <span className={`absolute inset-x-[3px] bottom-0 ${big ? 'h-[9px]' : 'h-[5px]'} bg-[#1f252c] rounded-t-[1px]`} />
        <span
          className={`absolute top-[2px] left-[2px] ${big ? 'h-[5px] w-[5px]' : 'h-[3px] w-[3px]'} rounded-full ${up ? (tone ?? 'bg-accent') : lost ? 'bg-red-400 hw-led-fault' : 'bg-white/10'} ${live ? 'hw-led-activity' : ''}`}
          style={live ? blinkStyle(activity / 20000, 0) : undefined}
        />
      </div>
      <span className={`${big ? 'text-[9px]' : 'text-[7px]'} font-mono leading-none ${up ? 'text-text-primary' : 'text-text-muted/40'}`}>{label}</span>
    </div>
  )
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="text-[0.6875rem] leading-4 font-mono rounded bg-amber-400/10 border border-amber-400/30 text-amber-200 px-1.5 py-[1px] whitespace-nowrap">{children}</span>
}

function PanelLabel({ children }: { children: ReactNode }) {
  return <span className="text-xs text-text-muted/60">{children}</span>
}

// ── power supply (rear panel) ──
function Psu({ title, health, value, tip, hover }: { title: string; health: Health; value: string; tip: ReactNode; hover: Hover }) {
  return (
    <div {...hover(tip)} className={`flex-1 min-h-[62px] rounded-[3px] border ${health === 'bad' ? 'border-red-400/70' : 'border-[#4b5563]'} bg-[#12161b] p-2 flex flex-col justify-between gap-1 cursor-default hover:border-accent/60 transition-colors`}>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${HEALTH_DOT[health]} ${health === 'bad' ? 'hw-led-fault' : ''}`} />
        <span className="text-xs text-text-primary truncate">{title}</span>
        <span className={`ml-auto font-mono text-[13px] font-medium ${HEALTH_TEXT[health]}`}>{value}</span>
      </div>
      <div className="flex items-end justify-between gap-2">
        {/* power supply fan grille */}
        <span className="h-9 w-9 shrink-0 rounded-full border border-[#4b5563]" style={{ backgroundImage: 'radial-gradient(circle, #4b5563 1.1px, transparent 1.4px)', backgroundSize: '5px 5px' }} />
        {/* C14 power inlet */}
        <span className="h-[22px] w-[34px] rounded-[3px] border border-[#4b5563] bg-black/70 flex items-center justify-center gap-[4px]">
          <span className="h-[8px] w-[2px] bg-[#4b5563]" /><span className="h-[8px] w-[2px] bg-[#4b5563] -translate-y-[2px]" /><span className="h-[8px] w-[2px] bg-[#4b5563]" />
        </span>
      </div>
    </div>
  )
}

// device caption above the chassis: name, short values, side
function DevHeader({ name, sub, children }: { name: string; sub?: string; side?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5">
      <span className="text-xs text-text-primary">{name}</span>
      {sub && <span className="text-xs text-text-muted hidden md:inline">{sub}</span>}
      {children}
    </div>
  )
}

function Chip({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`flex items-center gap-1 text-[0.625rem] leading-4 font-mono rounded border border-border/60 bg-background/40 px-1.5 py-px cursor-default ${tone ?? 'text-text-muted'}`}>{children}</span>
}

// rear panel: one grid for the server, cables and shelf — so the HBA ports sit above the I/O module ports
const BACK_GRID = 'flex-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)] gap-2'
const SAS_DX = 34 // port offset from the column centre, px
// Design geometry of the rear view (the diagram is always 1180 px wide — see ScaleToFit): the inner area starts at x=34
// and is 1112 wide; grid columns 1fr 1fr 0.9fr with an 8 gap.
// shelf height: as in the front view — 5 rows of 36 px bays, 3 px gaps, 8 px column padding
const SHELF_H = 5 * 36 + 4 * 3 + 8
const HBA_X = 34 + 385.9 + 377.9 / 2          // centre of the second column — the HBA ports sit there
const IO_RIGHT = 34 + 1112 - (150 + 8) - (230 + 8)   // right edge of the shelf I/O module block
const IO_PORT_X = IO_RIGHT - 14 - 32 - 6 - 16 // centre of port P1 (P1 and P2 sit in a row at the right edge)

const EMPTY_SERVER: HwServer = {
  key: '', bays: [], fans: [], psus: [], ambientC: null, watts: null, powerOn: null, cpuPct: null, memPct: null,
  raid: [], sda: { readBps: 0, writeBps: 0, iops: 0 }, nics: [], bmc: null, sas: { hba: '', ports: [], expanders: 0 },
}
// "5m", "3h", "2d" — time since the link was lost
const sinceShort = (ms: number) => { const m = Math.max(1, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d` }

// Bays are always drawn from the template: a removed disk is an empty bay, not a vanished cage.
const slotsOf = (tpl: { count: number; first: number }, bays: HwBay[]): HwBay[] =>
  Array.from({ length: tpl.count }, (_, i) => tpl.first + i).map(n => bays.find(b => b.bay === n) ?? { bay: n, disk: null })

const EMPTY_SHELF: HwShelf = { key: '', attachedTo: null, bays: [], psus: [], fans: [], temps: [], maxTempC: null, ioModules: [], pool: { name: '', state: null } }

export default function HardwareRack() {
  const t = useTranslations('infrastructure.hw')
  const tu = useTranslations('ui')
  const status = useAggEntry<HardwareSnapshot>('normal.hardware')
  const hw = status.data && 'servers' in status.data && 'switches' in status.data && 'peerNames' in status.data ? status.data : null
  const [tip, setTip] = useState<Tip | null>(null)
  const [view, setView] = useState<'front' | 'back'>('front')
  const inv = useInventory()

  const hover: Hover = useCallback((node: ReactNode) => {
    const place = (e: MouseEvent) => setTip({ x: e.clientX, y: e.clientY, node })
    return { onMouseEnter: place, onMouseMove: place, onMouseLeave: () => setTip(null) }
  }, [])

  if (!hw || !inv) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
          <span className="ml-auto"><DataStatus status={status} compact /></span>
        </div>
        <div className="text-xs text-text-muted py-10 text-center">{t('loading')}</div>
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

  const renderSwitch = ({ r: swR, d: sw }: (typeof swList)[number]) => {
    const swT = swR.tpl
  const portTip = (p: HwSwitchPort) => {
    const h: Health = p.up ? (p.errors > 0 ? 'warn' : 'ok') : p.lostSince ? 'bad' : 'empty'
    return (
      <TipBody title={t('swPort', { n: p.port })} sub={swT.uplinks.ports.includes(p.port) ? swT.uplinks.label : swT.ports.label} health={h} healthLabel={p.up ? t(h) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('noLink')}>
        {p.up && <Row k={t('speed')} v={t('mbit', { v: p.speedMbps })} />}
        {p.up && <Row k={t('traffic')} v={`↓ ${fmtRate(p.rxBps)} · ↑ ${fmtRate(p.txBps)}`} tone="text-accent" />}
        {p.errors > 0 && <Row k={t('errors1h')} v={p.errors} tone="text-yellow-400" />}
        {p.macs > 0 && <Row k={t('macs')} v={p.macs} />}
        {(p.devices ?? []).length > 0 && (
          <div className="pt-1">
            <div className="text-text-muted text-xs">{t('connected')}</div>
            {/* identified ones first: site devices, Proxmox containers and VMs, DNS names; then by vendor */}
            {[...p.devices].sort((a, b) => Number(!!b.known || !!b.name) - Number(!!a.known || !!a.name)).slice(0, 8).map(d => (
              <div key={d.mac} className="flex items-baseline gap-2 font-mono">
                <span className="text-text-primary truncate">{d.known ? peerName(d.known) : d.name || (d.vendor === 'random' ? t('randomMac') : d.vendor || t('unknownDevice'))}</span>
                {d.ip && <span className="text-text-muted text-xs">{d.ip}</span>}
                <span className="ml-auto text-text-muted/60 text-xs">{d.mac}</span>
              </div>
            ))}
            {p.devices.length > 8 && <div className="text-text-muted text-xs">+{p.devices.length - 8}</div>}
          </div>
        )}
        {p.up && p.macs === 0 && <div className="text-xs text-text-muted/80 pt-1">{t('noMac')}</div>}
      </TipBody>
    )
  }

    return (
      <div key={sw.key} className="mb-2">
      <DevHeader name={swR.title ?? sw.name} side={t('front')}>
        <Chip tone={sw.up ? 'text-accent' : sw.up === false ? 'text-red-400' : undefined}>{t('portsUp')}: {sw.ports.filter(p => p.up).length} / {sw.ports.length}</Chip>
      </DevHeader>
      <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
        <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
        <div
          {...hover(
            <TipBody title={sw.name} sub={t('netRole.switch')} health={sw.up ? 'ok' : sw.up === false ? 'bad' : 'unknown'} healthLabel={t(sw.up ? 'online' : sw.up === false ? 'offline' : 'unknown')}>
              <Row k="IP" v={net.find(d => d.kind === 'switch')?.ip ?? '—'} />
              {sw.uptimeSec !== null && <Row k={t('swUptime')} v={`${Math.floor(sw.uptimeSec / 86400)}d ${Math.floor((sw.uptimeSec % 86400) / 3600)}h`} />}
              <Row k={t('portsUp')} v={`${sw.ports.filter(p => p.up).length} / ${sw.ports.length}`} />
            </TipBody>,
          )}
          className="shrink-0 w-[104px] rounded-sm bg-[#0e1114] border border-[#2e353e] px-2 py-1.5 flex flex-col items-center justify-center gap-1.5 text-center cursor-default"
        >
          <span className="text-xs text-text-primary leading-tight">{swT.vendor}<br /><span className="font-normal text-text-muted text-xs">{swT.model}</span></span>
          <div className="flex items-center gap-2 text-[9px] font-mono text-text-muted">
            <span className="flex items-center gap-1"><span className={`h-[5px] w-[5px] rounded-full ${sw.up ? 'bg-accent' : 'bg-white/10'}`} />PWR</span>
            <span className="flex items-center gap-1"><span className={`h-[5px] w-[5px] rounded-full ${sw.up === false ? 'bg-orange-400 hw-led-fault' : 'bg-white/10'}`} />FAULT</span>
          </div>
        </div>
        {/* 24 10/100 ports: two blocks of 6 columns, odd ports on top; the blocks span the full width */}
        <div className="flex-1 flex items-stretch justify-end gap-2 overflow-x-auto">
          {Array.from({ length: Math.ceil(swT.ports.count / swT.ports.block) }, (_, block) => (
            <div key={block} className="shrink-0 grid grid-flow-col gap-x-[8px] gap-y-[6px] rounded-sm bg-[#0e1114] border border-[#2e353e] px-2.5 py-2" style={{ gridTemplateRows: `repeat(${swT.ports.rows ?? 2}, auto)` }}>
              {sw.ports.filter(p => p.port <= swT.ports.count && !swT.uplinks.ports.includes(p.port) && Math.floor((p.port - 1) / swT.ports.block) === block).map(p => (
                <Jack key={p.port} big up={p.up} activity={p.rxBps + p.txBps} label={String(p.port)} tip={portTip(p)} hover={hover} tone={p.errors > 0 ? 'bg-yellow-400' : undefined} lost={!p.up && !!p.lostSince} />
              ))}
            </div>
          ))}
          {/* uplinks: RJ-45 on top, SFP/mini-GBIC slots below */}
          {swT.uplinks.ports.length > 0 && <div className="shrink-0 rounded-sm bg-[#0e1114] border border-[#2e353e] px-2.5 py-2 flex flex-col justify-between gap-[6px]">
            <div className="flex gap-[10px]">
              {sw.ports.filter(p => swT.uplinks.ports.includes(p.port)).map(p => (
                <Jack key={p.port} big up={p.up} activity={p.rxBps + p.txBps} label={String(p.port)} tip={portTip(p)} hover={hover} wide lost={!p.up && !!p.lostSince} />
              ))}
            </div>
            <div className="flex gap-[10px]">
              {swT.sfp.map(n => (
                <div key={n} {...hover(<TipBody title={t('sfp', { n })} health="empty" healthLabel={t('empty')} />)}
                  className="w-[42px] h-[16px] rounded-[1px] border border-[#2e353e] bg-black/50 cursor-default" />
              ))}
            </div>
          </div>}
        </div>
        <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
      </div>
      </div>
    )
  }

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
    const gbUp = srvD.nics.find(n => n.up)

  const nicTip = (n: HwNic) => (
      <TipBody title={`${n.label} · ${n.dev}`} sub={srvT?.back.nics.chip} health={n.up ? 'ok' : n.lostSince ? 'bad' : 'empty'} healthLabel={n.up ? t('ok') : n.lostSince ? t('linkLost', { v: sinceShort(n.lostSince) }) : t('noLink')}>
        {n.up && n.speedMbps !== null && <Row k={t('speed')} v={t('mbit', { v: n.speedMbps })} />}
        {n.up && <Row k={t('traffic')} v={`↓ ${fmtRate(n.rxBps)} · ↑ ${fmtRate(n.txBps)}`} tone="text-accent" />}
        {n.up && uplink && <Row k={t('connected')} v={`${sw.name} · ${t('swPort', { n: uplink.port })}`} />}
        {n.mac && <div className="text-xs text-text-muted/60 pt-1 font-mono">{n.mac}</div>}
      </TipBody>
    )

    // rear expansion slot of the server: a card with external SAS (site.json → rack → cards) or a blank
    const slotBox = (n: number | undefined) => {
      if (n === undefined) return null
      const card = srvR?.entry.cards?.find(c => c.slot === n)
      if (!card || !(card.sasPorts ?? 0)) {
        return (
          <div {...hover(<TipBody title={card ? card.name : t('slotEmpty', { n })} health="empty" healthLabel={t('empty')} />)}
            className="h-[40px] rounded-[2px] border border-[#2e353e] bg-black/40 flex items-center px-2 text-xs font-mono text-text-muted/50 cursor-default"
            style={{ backgroundImage: 'repeating-linear-gradient(90deg, transparent 0 7px, rgba(255,255,255,0.04) 7px 9px)' }}>
            PCIe {n}{card ? ` · ${card.name}` : ''}
          </div>
        )
      }
      return (
        <div className="h-[40px] rounded-[2px] border border-[#4b5563] bg-[#151a20] relative flex items-center px-2">
          <span className="text-[0.625rem] font-mono text-text-muted truncate max-w-[30%]" title={`PCIe ${n} · ${card.name}`}>PCIe {n} · {card.name}</span>
          {sas.ports.map((p, i) => {
            // red only if the link existed and was lost; a port that has been empty for a long time is grey
            const h: Health = p.lanesUp === 0 ? (p.lostSince ? 'bad' : 'unknown') : p.lanesUp < p.lanes ? 'warn' : 'ok'
            return (
              <span key={p.port}
                {...hover(<TipBody title={t('hbaPort', { name: card.name, port: p.port })} sub={t('hbaDetail')} health={h} healthLabel={t(h === 'unknown' ? 'notConnected' : h)}>
                  <Row k="" v={p.lanesUp ? t('sasLanes', { up: p.lanesUp, total: p.lanes, gbit: p.gbit }) : p.lostSince ? t('linkLost', { v: sinceShort(p.lostSince) }) : t('sasDown')} />
                </TipBody>)}
                style={{ left: `calc(50% ${i === 0 ? '-' : '+'} ${SAS_DX}px)` }}
                className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-[46px] h-[20px] rounded-[2px] border text-xs font-mono flex items-center justify-center cursor-default ${h === 'ok' ? 'border-amber-400/30 text-amber-200/70 hover:border-amber-400/80 hover:text-amber-200' : h === 'warn' ? 'border-yellow-400/70 text-yellow-300' : h === 'bad' ? 'border-red-400 text-red-300 hw-led-fault' : 'border-[#3a424d] text-text-muted/60'} transition-colors`}>
                {p.port}
              </span>
            )
          })}
        </div>
      )
    }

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
        className={`w-[150px] shrink-0 self-stretch rounded-[3px] border ${f.ok ? 'border-[#4b5563]' : 'border-red-400/70'} bg-[#12161b] flex flex-col items-center justify-center gap-3 cursor-default hover:border-accent/60 transition-colors`}>
        <div className="h-[110px] w-[110px] rounded-[4px] border border-[#3a424d] flex items-center justify-center" style={{ backgroundImage: 'radial-gradient(circle, #2e353e 1.2px, transparent 1.5px)', backgroundSize: '7px 7px' }}>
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
              <div className="flex-1 rounded-sm bg-[#0e1114] border border-[#2e353e] px-1.5 flex items-center gap-2">
                <span className="flex gap-1 text-text-muted/70 text-xs">
                  {Array.from({ length: srvT.front.usb }, (_, i) => i + 1).map(n => <span key={n} {...hover(<TipBody title={t('usbN', { n, total: srvT.front.usb })} health="empty" healthLabel={t('empty')} />)} className="cursor-default rounded-[2px] border border-[#3a424d] bg-black/50 p-[2px]"><Usb size={10} /></span>)}
                </span>
                <span {...hover(<TipBody title="VGA" health="empty" healthLabel={t('empty')} />)} className="cursor-default text-text-muted/70 text-xs"><MonitorSmartphone size={10} /></span>
                {/* LCD — like on a real server: power draw and inlet temperature */}
                <div
                  {...hover(<TipBody title={t('lcd')} sub={t('lcdSub')} health={ambientH} healthLabel={t(ambientH)}>
                    <Row k={t('draw')} v={srvD.watts === null ? '—' : `${srvD.watts} W`} />
                    <Row k={t('ambient')} v={srvD.ambientC === null ? '—' : `${srvD.ambientC} °C`} />
                    <Row k={t('cpu')} v={srvD.cpuPct === null ? '—' : `${srvD.cpuPct}%`} />
                    <Row k={t('mem')} v={srvD.memPct === null ? '—' : `${srvD.memPct}%`} />
                  </TipBody>)}
                  className={`flex-1 rounded-[2px] px-2.5 py-[7px] font-mono text-[13px] leading-none flex justify-between cursor-default border ${ambientH === 'ok' ? 'bg-[#0a2a4a] border-[#1d5fa8] text-[#9fd0ff]' : 'bg-[#4a2a0a] border-[#a8651d] text-[#ffd09f]'}`}
                  style={{ textShadow: '0 0 6px currentColor' }}
                >
                  <span>{srvD.watts === null ? '--' : srvD.watts} W</span>
                  <span>{srvD.ambientC === null ? '--' : srvD.ambientC} °C</span>
                </div>
              </div>
              {srvT.front.optical && <div {...hover(<TipBody title={t('dvd')} sub={srvT.front.optical} health="ok" healthLabel={t('ok')} />)}
                className="h-[12px] rounded-[2px] border border-[#3a424d] bg-[#0e1114] flex items-center px-1.5 gap-1 cursor-default">
                <Disc3 size={8} className="text-text-muted/60 text-xs" /><span className="h-[2px] flex-1 bg-black/60 rounded" />
              </div>}
            </div>
            {/* bays from the template, numbered by column (0/1, 2/3, 4/5) */}
            <div className="flex-1 min-w-0 grid grid-flow-col gap-[4px]" style={bayGrid(srvT.front.bays)}>
              {slotsOf(srvT.front.bays, srvD.bays).map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical={false} shared />)}
            </div>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>

          {/* inside: the fan modules (each with 2 rotors A/B) stand in a row behind the drive cage */}
          {srvT.front.fanModules > 0 && <div className="mx-7 mt-1.5 rounded border border-dashed border-border/60 bg-black/20 px-2 py-1.5 flex items-center gap-3">
            <PanelLabel>{t('inside')}</PanelLabel>
            <div className="flex-1 grid gap-2" style={{ gridTemplateColumns: `repeat(${srvT.front.fanModules}, minmax(0, 1fr))` }}>
              {Array.from({ length: srvT.front.fanModules }, (_, m) => m).map(m => (
                <div key={m} className="flex items-center justify-center gap-1 rounded bg-[#12161b] border border-[#2e353e] py-1">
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
              <div className="flex-1 min-w-0 flex gap-[3px] rounded-sm border border-[#2e353e] bg-black/40 p-1.5 overflow-x-auto">
                {shelfBays.map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical />)}
              </div>
            ) : (
              <div className="flex-1 min-w-0 grid gap-2" style={{ gridTemplateColumns: `repeat(${shT.front.bays.cols}, minmax(0, 1fr))` }}>
                {Array.from({ length: shT.front.bays.cols }, (_, col) => (
                  <div key={col} className="flex flex-col gap-[3px] rounded-sm border border-[#2e353e] bg-black/40 p-1">
                    {shelfBays.slice(col * shT.front.bays.rows, (col + 1) * shT.front.bays.rows).map(b => <Bay key={b.bay} b={b} t={t} hover={hover} vertical={false} />)}
                  </div>
                ))}
              </div>
            )}
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-7 pt-1.5">
            {(['raidz', 'special', 'l2arc', 'system'] as const).map(k => (
              <span key={k} className="flex items-center gap-1.5 text-[0.625rem] text-text-muted"><span className="h-[5px] w-3 rounded-sm" style={{ background: ROLE_COLOR[k] }} />{t(`role.${k}`)}</span>
            ))}
          </div>
          </>)}
        </>
      ) : (
        <>
          {/* ── server rear: a slot above BMC/serial/VGA, a slot above USB and network ports, PSUs on the right (layout — from the template) ── */}
          {srvT && (
          <div className={`${CHASSIS} flex items-stretch gap-2 p-1.5`}>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
            <div className={BACK_GRID}>
              {/* column 1 */}
              <div className="flex flex-col gap-1.5">
                {slotBox(srvT.back.slots[0])}
                <div className="flex-1 rounded-sm bg-[#0e1114] border border-[#2e353e] px-3 py-2 flex items-end justify-around gap-3">
                  <Jack big wide up={srvD.bmc ? srvD.bmc.reachable : null} activity={0} label={srvT.back.bmc.label} hover={hover} tone="bg-pink-400"
                    tip={<TipBody title={t('bmc', { name: srvT.back.bmc.name })} sub={srvD.bmc ? `${srvD.bmc.ip} · ${srvD.bmc.nicMode}` : undefined}
                      health={srvD.bmc?.reachable ? 'ok' : 'warn'} healthLabel={t(srvD.bmc?.reachable ? 'online' : 'offline')}>
                      <div className="text-xs text-text-muted/80">{t(srvD.bmc?.reachable ? 'bmcUp' : 'bmcDown')}</div>
                    </TipBody>} />
                  {/* each connector has its own tip: what it is and that nothing is plugged in */}
                  <div className="flex items-end gap-3">
                    <span {...hover(<TipBody title={t('portCom')} sub={t('notConnected')} health="empty" healthLabel={t('empty')} />)} className="flex flex-col items-center gap-[2px] cursor-default"><span className="w-[52px] h-[20px] rounded-[3px] border border-[#3a424d] bg-black/50" /><span className="text-xs font-mono leading-none text-text-muted/40">COM</span></span>
                    <span {...hover(<TipBody title={t('portVga')} sub={t('notConnected')} health="empty" healthLabel={t('empty')} />)} className="flex flex-col items-center gap-[2px] cursor-default"><span className="w-[52px] h-[20px] rounded-[3px] border border-[#3a424d] bg-[#0b1a33]" /><span className="text-xs font-mono leading-none text-text-muted/40">VGA</span></span>
                  </div>
                </div>
              </div>
              {/* column 2 */}
              <div className="flex flex-col gap-1.5">
                {slotBox(srvT.back.slots[1])}
                <div className="flex-1 rounded-sm bg-[#0e1114] border border-[#2e353e] px-3 py-2 flex items-end justify-around gap-3">
                  <div className="flex flex-col items-center gap-[3px]">
                  <div className="flex gap-[6px]">
                    {Array.from({ length: srvT.back.usb }, (_, i) => i + 1).map(n => {
                      const l = usbLink(n)
                      return (
                        <span key={n} {...hover(<TipBody title={l ? `${t('usbN', { n, total: srvT.back.usb })} → ${hw.peerNames[l.to] ?? shList.find(x => x.d.key === l.to)?.r.title ?? l.to}` : t('usbN', { n, total: srvT.back.usb })} sub={l?.note} health={l ? 'ok' : 'empty'} healthLabel={t(l ? 'ok' : 'empty')} />)}
                          className={`h-[15px] w-[34px] rounded-[2px] border cursor-default flex items-center justify-center ${l ? 'border-amber-400/70 bg-amber-400/15' : 'border-[#3a424d] bg-black/50'}`}>
                          <span className={`h-[4px] w-[22px] rounded-[1px] ${l ? 'bg-amber-300/80' : 'bg-[#2e353e]'}`} />
                        </span>
                      )
                    })}
                  </div>
                  <span className="text-xs font-mono leading-none text-text-muted">USB</span>
                  </div>
                  <div className="flex gap-[8px]">
                    {srvD.nics.map(n => <Jack key={n.dev} big up={n.up} activity={n.rxBps + n.txBps} label={n.label} tip={nicTip(n)} hover={hover} lost={!n.up && !!n.lostSince} />)}
                  </div>
                </div>
              </div>
              {/* column 3: two power supplies */}
              <div className="flex gap-2">
                {srvD.psus.map(p => {
                  const h: Health = p.watts > 5 ? 'ok' : 'bad'
                  return <Psu key={p.n} title={t('psuN', { n: p.n })} health={h} value={`${p.watts} W`} hover={hover}
                    tip={<TipBody title={t('psuN', { n: p.n })} sub={srvT.back.psus.spec} health={h} healthLabel={t(h)}>
                      <Row k="" v={t('psuDetail', { v: p.volts.toFixed(0), a: p.amps.toFixed(2), w: p.watts })} />
                    </TipBody>} />
                })}
              </div>
            </div>
            <div className={EAR}><span className="h-1.5 w-1.5 rounded-full bg-black/60" /><span className="h-1.5 w-1.5 rounded-full bg-black/60" /></div>
          </div>
          )}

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
                const color = !up ? '#f87171' : p.lanesUp === p.lanes ? '#fbbf24' : '#facc15'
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
                        <div className="text-xs text-text-muted/80 pt-1">{t('sasNote')}</div>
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
              <div className="relative flex-1 flex flex-col gap-1.5">
                {shD.ioModules.map((m, mi) => {
                  // the HBA port the module is really attached to; if the module does not answer — the port with the same letter
                  const port = sas.ports.find(p => p.port === m.hbaPort) ?? sas.ports.find(p => p.port === m.module) ?? sas.ports[mi]
                  const linked = m.present && (port?.lanesUp ?? 0) > 0
                  const p1Lost = !linked && !!(m.lostSince || port?.lostSince)
                  const usb = srvR?.entry.usbLinks?.find(x => x.to === shR?.entry.device && (x.module ?? shD.ioModules[0]?.module) === m.module)
                  const sq = 'h-[32px] w-[32px] rounded-[3px] border text-xs font-mono flex items-center justify-center'
                  // the module does not answer: red if the link existed recently, otherwise grey "not connected"
                  const mh: Health = m.present ? (m.ok ? 'ok' : 'bad') : m.lostSince ? 'bad' : 'unknown'
                  return (
                    <div key={m.module}
                      {...hover(<TipBody title={t('ioModule', { m: m.module })} sub={t('ioModuleDetail', { m: m.module })} health={mh} healthLabel={t(mh === 'unknown' ? 'notConnected' : mh)}>
                        {!m.present && <Row k="" v={m.lostSince ? t('linkLost', { v: sinceShort(m.lostSince) }) : t('noAnswer')} tone={m.lostSince ? 'text-red-400' : 'text-text-muted'} />}
                        {port && <Row k="P1" v={linked ? `${srvR?.title ?? ''} · ${port.port} · ${t('sasLanes', { up: port.lanesUp, total: port.lanes, gbit: port.gbit })}` : p1Lost ? t('linkLost', { v: sinceShort((m.lostSince ?? port.lostSince) as number) }) : t('sasDown')} tone={linked ? undefined : p1Lost ? 'text-red-400' : 'text-text-muted'} />}
                        <Row k="P2" v={t('empty')} tone="text-text-muted" />
                        <Row k="USB-B" v={usb ? `${srvR?.title ?? ''} · USB${usb.port}` : t('empty')} tone={usb ? undefined : 'text-text-muted'} />
                      </TipBody>)}
                      className={`flex-1 min-h-[72px] rounded-[3px] border ${mh === 'ok' ? 'border-[#4b5563]' : mh === 'bad' ? 'border-red-400/70' : 'border-[#3a424d] opacity-70'} bg-[#12161b] flex items-center gap-3 pl-3 pr-[14px] cursor-default hover:border-accent/60 transition-colors`}>
                      <span className={`h-[7px] w-[7px] rounded-full ${mh === 'ok' ? 'bg-accent' : mh === 'bad' ? 'bg-red-400 hw-led-fault' : 'bg-text-muted/40'}`} />
                      <span className="text-xs font-mono text-text-primary">I/O {m.module}</span>
                      {/* USB-B service port */}
                      <span className="flex flex-col items-center gap-[2px]">
                        <span className={`${sq} ${usb ? 'border-amber-400/70 bg-amber-400/10' : 'border-[#3a424d] bg-black/50'}`}>{usb && <Usb size={15} className="text-amber-300" />}</span>
                        <span className={`text-xs font-mono leading-none ${usb ? 'text-text-primary' : 'text-text-muted/50'}`}>USB-B</span>
                      </span>
                      {/* SAS ports — square, in a row at the right edge */}
                      <span className="ml-auto flex gap-[6px]">
                        <span className={`${sq} ${linked ? 'border-amber-400/50 text-amber-200/80' : p1Lost ? 'border-red-400/80 text-red-300 hw-led-fault' : 'border-[#3a424d] text-text-muted/50'} bg-black/50`}>P1</span>
                        <span className={`${sq} border-[#3a424d] text-text-muted/50 bg-black/50 text-xs`}>P2</span>
                      </span>
                    </div>
                  )
                })}
              </div>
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
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-2">
          <Segmented options={[{ value: 'front', label: t('front') }, { value: 'back', label: t('back') }]} value={view} onChange={(v: 'front' | 'back') => setView(v)} />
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

      {swList.map(renderSwitch)}


      {units.map(renderUnit)}
      </ScaleToFit>

      {tip && (
        <div
          className="fixed z-50 pointer-events-none rounded-lg border border-border bg-surface/95 backdrop-blur px-3 py-2 shadow-2xl"
          style={{
            left: Math.min(tip.x + 14, (typeof window !== 'undefined' ? window.innerWidth : 1600) - 330),
            top: tip.y + 16 > (typeof window !== 'undefined' ? window.innerHeight : 900) - 320 ? tip.y - 16 : tip.y + 16,
            transform: tip.y + 16 > (typeof window !== 'undefined' ? window.innerHeight : 900) - 320 ? 'translateY(-100%)' : undefined,
          }}
        >
          {tip.node}
        </div>
      )}
    </div>
  )
}
