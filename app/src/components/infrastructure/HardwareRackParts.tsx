'use client'

// Pieces of the hardware diagram (HardwareRack): disk bays, network jacks, power supplies, the tooltip,
// shared styles and layout constants.

import Link from 'next/link'
import { roleKey, type DiskRoleKey } from '@/lib/disk-role'
import { useSyncExternalStore, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import type { HwBay, HwDisk, HwServer, HwShelf } from '@/lib/collect/collectors/hardware'

export type Health = 'ok' | 'warn' | 'bad' | 'empty' | 'unknown'
type T = ReturnType<typeof useTranslations>
export type Hover = (node: ReactNode) => { onMouseEnter: (e: MouseEvent) => void; onMouseMove: (e: MouseEvent) => void; onMouseLeave: () => void }

export const HEALTH_TEXT: Record<Health, string> = {
  ok: 'text-accent', warn: 'text-yellow-400', bad: 'text-red-400', empty: 'text-text-muted', unknown: 'text-text-muted',
}
export const HEALTH_DOT: Record<Health, string> = {
  ok: 'bg-accent', warn: 'bg-yellow-400', bad: 'bg-red-400', empty: 'bg-text-muted/30', unknown: 'bg-text-muted/50',
}
export const CHASSIS = 'rounded-md border border-hw-chassis-border bg-linear-to-b from-hw-chassis-top to-hw-chassis-bottom shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_2px_8px_rgba(0,0,0,0.35)]'
export const EAR = 'w-5 shrink-0 self-stretch rounded-xs bg-linear-to-b from-hw-edge to-hw-ear-bottom border border-hw-border flex flex-col items-center justify-around py-1'

// disk role colours: the theme's distinct hues (globals.css → --distinct-N), readable on both themes
export const ROLE_COLOR: Record<DiskRoleKey, string> = {
  raidz: 'var(--distinct-1)', mirror: 'var(--distinct-12)', stripe: 'var(--distinct-7)', special: 'var(--distinct-5)', log: 'var(--distinct-8)',
  l2arc: 'var(--distinct-2)', spare: 'var(--distinct-9)', dedup: 'var(--distinct-6)', system: 'var(--distinct-3)', unknown: 'rgb(var(--text-muted))',
}

export function diskHealth(d: HwDisk): Health {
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
export const fmtRate = (bps: number) => `${fmtBytes(bps)}/s`

// activity → LED blink period; below the threshold it is steadily on
function blinkStyle(rate: number, idleBelow = 0.2): CSSProperties | undefined {
  if (rate < idleBelow) return undefined
  return { animationDuration: `${Math.min(1.6, Math.max(0.09, 1.2 / Math.sqrt(rate))).toFixed(2)}s` }
}
export const spinStyle = (rpm: number): CSSProperties => ({ animationDuration: `${Math.min(4, Math.max(0.25, 3600 / Math.max(rpm, 1))).toFixed(2)}s` })

interface Tip { x: number; y: number; node: ReactNode }

export interface TipStore { get: () => Tip | null; set: (t: Tip | null) => void; subscribe: (l: () => void) => () => void }
export function createTipStore(): TipStore {
  let tip: Tip | null = null
  const ls = new Set<() => void>()
  return {
    get: () => tip,
    set: (t) => { tip = t; ls.forEach((l) => l()) },
    subscribe: (l) => { ls.add(l); return () => { ls.delete(l) } },
  }
}

export function RackTooltip({ store }: { store: TipStore }) {
  const tip = useSyncExternalStore(store.subscribe, store.get, () => null)
  if (!tip) return null
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1600
  const vh = typeof window !== 'undefined' ? window.innerHeight : 900
  const above = tip.y + 16 > vh - 320
  return (
    <div
      className="fixed z-50 pointer-events-none rounded-lg border border-border bg-surface/95 backdrop-blur-sm px-3 py-2 shadow-2xl"
      style={{ left: Math.min(tip.x + 14, vw - 330), top: above ? tip.y - 16 : tip.y + 16, transform: above ? 'translateY(-100%)' : undefined }}
    >
      {tip.node}
    </div>
  )
}

export function Row({ k, v, tone }: { k: string; v: ReactNode; tone?: string }) {
  return (
    <div className="flex justify-between gap-4">
      <span className="text-text-muted text-xs">{k}</span>
      <span className={`font-mono text-right ${tone ?? 'text-text-primary'}`}>{v}</span>
    </div>
  )
}

export function TipBody({ title, sub, health, healthLabel, children }: {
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

export function DiskTip({ d, t, shared }: { d: HwDisk; t: T; shared?: boolean }) {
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
      {shared && <div className="text-xs text-text-muted pt-1">{t('sharedIo')}</div>}
      <div className="text-xs text-text-muted pt-1 font-mono break-all">{d.serial} · {d.blockDevice}</div>
    </TipBody>
  )
}

// ── bay with a drive caddy ──
export function Bay({ b, t, hover, vertical, shared }: { b: HwBay; t: T; hover: Hover; vertical: boolean; shared?: boolean }) {
  const d = b.disk
  const size = vertical ? 'h-[96px] flex-1 min-w-[18px]' : 'h-[36px] w-full'
  if (!d) {
    return (
      <div
        {...hover(<TipBody title={t('bayEmpty', { n: b.bay })} health="empty" healthLabel={t('empty')} />)}
        className={`${size} rounded-[2px] border border-hw-edge-dim bg-hw-deep flex ${vertical ? 'items-end justify-center' : 'items-center pl-2'}`}
        style={{ backgroundImage: 'repeating-linear-gradient(135deg, transparent 0 5px, rgba(255,255,255,0.025) 5px 6px)' }}
      >
        <span className={`text-[8px] font-mono text-text-muted ${vertical ? 'pb-0.5' : ''}`}>{b.bay}</span>
      </div>
    )
  }
  const h = diskHealth(d)
  const led = h === 'bad' ? 'bg-red-400 hw-led-fault' : h === 'warn' ? 'bg-yellow-400' : 'bg-accent'
  const active = d.iops >= 0.2
  const ring = h === 'bad' ? 'border-red-400/70' : h === 'warn' ? 'border-yellow-400/60' : 'border-hw-border'
  return (
    <div
      {...hover(<DiskTip d={d} t={t} shared={shared} />)}
      className={`${size} relative rounded-[2px] border ${ring} bg-linear-to-b from-hw-edge-mid to-hw-slot-2 cursor-default
        hover:brightness-125 motion-safe:hover:-translate-y-px transition-[transform,filter] duration-150 overflow-hidden`}
    >
      <span className={vertical ? 'absolute left-0 right-0 bottom-0 h-[5px]' : 'absolute left-0 top-0 bottom-0 w-[5px]'} style={{ background: ROLE_COLOR[roleKey(d.role)] }} />
      <span className={`absolute ${vertical ? 'top-1 left-1/2 -translate-x-1/2 flex-col' : 'top-1/2 -translate-y-1/2 right-1.5'} flex gap-[3px]`}>
        <span className={`h-[5px] w-[5px] rounded-full ${led}`} />
        <span className={`h-[5px] w-[5px] rounded-full ${active ? 'bg-sky-300 hw-led-activity' : 'bg-sky-300/20'}`} style={active ? blinkStyle(d.iops) : undefined} />
      </span>
      <span
        className={`absolute ${vertical ? 'inset-x-[3px] top-[22px] bottom-[18px]' : 'inset-y-[5px] left-[22px] right-[22px]'} opacity-25`}
        style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--text-muted)) 0.7px, transparent 0.9px)', backgroundSize: '4px 4px' }}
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
export function Jack({ up, activity, label, tip, hover, wide, tone, big, lost, anchor }: {
  up: boolean | null; activity: number; label: string; tip: ReactNode; hover: Hover; wide?: boolean; tone?: string; big?: boolean; lost?: boolean; anchor?: string
}) {
  const live = up === true && activity > 512
  const box = big ? (wide ? 'w-[42px] h-[28px]' : 'w-[32px] h-[28px]') : (wide ? 'w-[26px] h-[14px]' : 'w-[17px] h-[14px]')
  return (
    <div {...hover(tip)} data-anchor={anchor} className="flex flex-col items-center gap-[2px] cursor-default group">
      <div className={`${box} rounded-[2px] border relative
        ${up ? 'border-hw-port-up bg-hw-port' : lost ? 'border-red-400/80 bg-hw-port' : 'border-hw-edge-dim bg-hw-port/60'} group-hover:border-accent/70 transition-colors`}>
        <span className={`absolute inset-x-[3px] bottom-0 ${big ? 'h-[9px]' : 'h-[5px]'} bg-hw-slot rounded-t-[1px]`} />
        <span
          className={`absolute top-[2px] left-[2px] ${big ? 'h-[5px] w-[5px]' : 'h-[3px] w-[3px]'} rounded-full ${up ? (tone ?? 'bg-accent') : lost ? 'bg-red-400 hw-led-fault' : 'bg-white/10'} ${live ? 'hw-led-activity' : ''}`}
          style={live ? blinkStyle(activity / 20000, 0) : undefined}
        />
      </div>
      <span className={`${big ? 'text-[9px]' : 'text-[7px]'} font-mono leading-none ${up ? 'text-text-primary' : 'text-text-muted'}`}>{label}</span>
    </div>
  )
}

export function Tag({ children }: { children: ReactNode }) {
  return <span className="text-[0.6875rem] leading-4 font-mono rounded-sm bg-amber-400/10 border border-amber-400/30 text-amber-200 px-1.5 py-px whitespace-nowrap">{children}</span>
}

export function PanelLabel({ children }: { children: ReactNode }) {
  return <span className="text-xs text-text-muted">{children}</span>
}

// ── power supply (rear panel) ──
export function Psu({ title, health, value, tip, hover }: { title: string; health: Health; value: string; tip: ReactNode; hover: Hover }) {
  return (
    <div {...hover(tip)} className={`flex-1 min-h-[62px] rounded-[3px] border ${health === 'bad' ? 'border-red-400/70' : 'border-hw-border'} bg-hw-panel p-2 flex flex-col justify-between gap-1 cursor-default hover:border-accent/60 transition-colors`}>
      <div className="flex items-center gap-1.5 whitespace-nowrap">
        <span className={`h-[7px] w-[7px] shrink-0 rounded-full ${HEALTH_DOT[health]} ${health === 'bad' ? 'hw-led-fault' : ''}`} />
        <span className="text-xs text-text-primary truncate">{title}</span>
        <span className={`ml-auto font-mono text-[13px] font-medium ${HEALTH_TEXT[health]}`}>{value}</span>
      </div>
      <div className="flex items-end justify-between gap-2">
        {/* power supply fan grille */}
        <span className="h-9 w-9 shrink-0 rounded-full border border-hw-border" style={{ backgroundImage: 'radial-gradient(circle, rgb(var(--hw-border)) 1.1px, transparent 1.4px)', backgroundSize: '5px 5px' }} />
        {/* C14 power inlet */}
        <span className="h-[22px] w-[34px] rounded-[3px] border border-hw-border bg-black/70 flex items-center justify-center gap-[4px]">
          <span className="h-[8px] w-[2px] bg-hw-border" /><span className="h-[8px] w-[2px] bg-hw-border translate-y-[-2px]" /><span className="h-[8px] w-[2px] bg-hw-border" />
        </span>
      </div>
    </div>
  )
}

// device caption above the chassis: name, short values, side
export function DevHeader({ name, sub, lead, href, children }: { name: string; sub?: string; side?: string; lead?: ReactNode; href?: string; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5">
      <span className="inline-flex items-center gap-1.5 text-xs text-text-primary">{lead}{href ? <Link href={href} className="hover:text-accent">{name}</Link> : name}</span>
      {sub && <span className="text-xs text-text-muted hidden md:inline">{sub}</span>}
      {children}
    </div>
  )
}

export function Chip({ children, tone }: { children: ReactNode; tone?: string }) {
  return <span className={`flex items-center gap-1 text-[0.625rem] leading-4 font-mono rounded-sm border border-border/60 bg-background/40 px-1.5 py-px cursor-default ${tone ?? 'text-text-muted'}`}>{children}</span>
}

// rear panel: one grid for the server, cables and shelf — so the HBA ports sit above the I/O module ports
export const BACK_GRID = 'flex-1 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.9fr)] gap-2'
export const SAS_DX = 34 // port offset from the column centre, px
// Design geometry of the rear view (the diagram is always 1180 px wide — see ScaleToFit): the inner area starts at x=34
// and is 1112 wide; grid columns 1fr 1fr 0.9fr with an 8 gap.
// shelf height: as in the front view — 5 rows of 36 px bays, 3 px gaps, 8 px column padding
export const SHELF_H = 5 * 36 + 4 * 3 + 8
export const HBA_X = 34 + 385.9 + 377.9 / 2          // centre of the second column — the HBA ports sit there
const IO_RIGHT = 34 + 1112 - (150 + 8) - (230 + 8)   // right edge of the shelf I/O module block
export const IO_PORT_X = IO_RIGHT - 14 - 32 - 6 - 16 // centre of port P1 (P1 and P2 sit in a row at the right edge)

export const EMPTY_SERVER: HwServer = {
  key: '', bays: [], fans: [], psus: [], ambientC: null, watts: null, powerOn: null, cpuPct: null, memPct: null,
  raid: [], sda: { readBps: 0, writeBps: 0, iops: 0 }, nics: [], bmc: null, sas: { hba: '', ports: [], expanders: 0 },
}
// "5m", "3h", "2d" — time since the link was lost
export const sinceShort = (ms: number) => { const m = Math.max(1, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d` }

// Bays are always drawn from the template: a removed disk is an empty bay, not a vanished cage.
export const slotsOf = (tpl: { count: number; first: number }, bays: HwBay[]): HwBay[] =>
  Array.from({ length: tpl.count }, (_, i) => tpl.first + i).map(n => bays.find(b => b.bay === n) ?? { bay: n, disk: null })

export const EMPTY_SHELF: HwShelf = { key: '', attachedTo: null, bays: [], psus: [], fans: [], temps: [], maxTempC: null, ioModules: [], pool: { name: '', state: null } }
