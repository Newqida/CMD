'use client'

// Dashboard "Storage": what the node stores data on, for any site (data — Proxmox API, normal.storageLayout).
//   cards — the root (ZFS rpool / LVM / a disk) and every ZFS pool: usage, layout (raidz, mirror, special, log,
//           cache), health, fragmentation, the last scrub, live read/write; under each — the Proxmox storages on it
//   chart — disk I/O over the Dashboard range, switchable: by pools (with the root) or by vdevs of the pools

import { useNow } from '@/lib/useNow'
import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import { HardDrive, Database, ArrowDownToLine, ArrowUpFromLine, AlertTriangle, Activity } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import { useChartRange, ChartRangePicker, Segmented, fmtRangeTick } from './RangeContext'
import type { StorageLayout, LayoutPool } from '@/lib/collect/storageLayout'
import { usePolling } from '@/lib/usePolling'
import { useAggOverride } from '@/lib/aggOverride'

interface PoolIo { readBps: number; writeBps: number; readIops: number; writeIops: number }
type View = 'pools' | 'vdevs'
type Metric = 'bytes' | 'iops'
interface IoResp { groups: { key: string; label: string; kind: string }[]; data: Record<string, number>[] }

const READ = 'var(--chart-2)'
const WRITE = 'var(--chart-1)'

function bytes(n: number): string {
  if (!n || !Number.isFinite(n)) return '0 B'
  const u = ['B', 'kB', 'MB', 'GB', 'TB', 'PB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(n >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}
const rate = (v: number, m: Metric) => (m === 'bytes' ? `${bytes(v)}/s` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : v.toFixed(0))
const barTone = (f: number) => (f >= 0.9 ? 'bg-red-400' : f >= 0.75 ? 'bg-yellow-400' : 'bg-accent')

function Bar({ used, total }: { used: number; total: number }) {
  const f = total > 0 ? used / total : 0
  return (
    <div className="h-1.5 w-full bg-background rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${barTone(f)} w-full origin-left transition-transform duration-300 `} style={{ transform: `scaleX(${Math.min(1, (Math.min(100, f * 100)) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
    </div>
  )
}

function ago(sec: number, t: (k: string, v?: Record<string, string | number>) => string): string {
  const d = Math.floor((Date.now() / 1000 - sec) / 86400)
  return d < 1 ? t('today') : t('daysAgo', { n: d })
}

// storages that live on this backing ("zfs:<pool>", "lvm:<vg>", "root")
function StorageList({ items }: { items: StorageLayout['storages'] }) {
  if (items.length === 0) return null
  // "local" (the Proxmox default storage on the root) always first, the rest by name
  const sorted = items.slice().sort((a, b) => Number(b.storage === 'local') - Number(a.storage === 'local') || a.storage.localeCompare(b.storage))
  return (
    <div className="border-t border-border/50 pt-2 space-y-1.5">
      {sorted.map(s => (
        <div key={s.storage} className={`text-xs ${s.active ? '' : 'opacity-50'}`}>
          <div className="flex items-center gap-2">
            <span className="text-text-primary font-medium">{s.storage}</span>
            <span className="ml-auto font-mono text-text-muted shrink-0 text-xs">{bytes(s.used)} / {bytes(s.total)}</span>
          </div>
          <div className="mt-1"><Bar used={s.used} total={s.total} /></div>
        </div>
      ))}
    </div>
  )
}

function RootCard({ layout }: { layout: StorageLayout }) {
  const t = useTranslations('dashboard.storage')
  const r = layout.root
  const on = layout.storages.filter(s => s.on === 'root' || (r.kind === 'lvm' && s.on === `lvm:${r.name}`) || (r.kind === 'zfs' && s.on === `zfs:${r.name}`))
  const kind = r.kind === 'lvm' ? `LVM ${r.name}` : r.kind === 'zfs' ? `ZFS ${r.name}` : r.name
  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <HardDrive size={16} className="ic-storage" />
        <span className="text-text-primary  text-sm font-medium">{t('root')}</span>
        <span className="ml-auto text-xs font-mono text-text-muted">{kind}{r.devices.length ? ` · ${r.devices.join(', ')}` : ''}</span>
      </div>
      <div>
        <div className="flex items-baseline justify-between mb-1">
          <span className="text-xl font-mono font-semibold text-text-primary">{r.total ? Math.round((r.used / r.total) * 100) : 0}%</span>
          <span className="text-xs font-mono text-text-muted">{bytes(r.used)} / {bytes(r.total)}</span>
        </div>
        <Bar used={r.used} total={r.total} />
      </div>
      <StorageList items={on} />
    </div>
  )
}

// What lives on a pool, as a share of the space it really has: the pool itself first, then its folders
function PoolStorages({ items, whole, usable }: { items: StorageLayout['storages']; whole?: string; usable: number }) {
  const t = useTranslations('dashboard.storage')
  if (items.length === 0) return null
  const sorted = items.slice().sort((a, b) => Number(b.storage === whole) - Number(a.storage === whole) || a.storage.localeCompare(b.storage))
  return (
    <div className="border-t border-border/50 pt-3 space-y-2">
      {sorted.map(s => (
        <div key={s.storage} className={`flex items-center gap-2 text-xs ${s.active ? '' : 'opacity-50'}`}>
          <span className="text-text-primary font-medium">{s.storage}</span>
          {s.storage === whole && <span className="text-text-muted">{t('wholePool')}</span>}
          <span className="ml-auto font-mono text-text-muted">{s.storage === whole ? `${bytes(s.used)} / ${bytes(s.total)}` : bytes(s.used)} · {usable ? Math.round((s.used / usable) * 100) : 0}%</span>
        </div>
      ))}
    </div>
  )
}

const HEALTH_TONE: Record<string, string> = { ONLINE: 'text-accent border-accent/30 bg-accent/5', DEGRADED: 'text-yellow-400 border-yellow-400/40 bg-yellow-400/5' }

/** `system` — the disks of the root when the system lives on this pool: one card says both, the disks are the same. */
function PoolCard({ pool, io, storages, system }: { pool: LayoutPool; io?: PoolIo; storages: StorageLayout['storages']; system?: string[] }) {
  const t = useTranslations('dashboard.storage')
  const nowMs = useNow()
  // the pool counts its raw disks, parity and all; the storage Proxmox keeps on it knows what is left to use
  const whole = storages.filter(s => s.type === 'zfspool' && s.active && s.total > 0).sort((a, b) => b.total - a.total)[0]
  const room = whole ? { used: whole.used, total: whole.total } : { used: pool.alloc, total: pool.size }
  const bad = pool.health !== 'ONLINE' || pool.groups.some(g => g.vdevs.some(v => v.state !== 'ONLINE' || v.disks.some(d => d.errors > 0 || (d.state && d.state !== 'ONLINE'))))
  const dataErrors = pool.errors && !/^No known data errors/i.test(pool.errors)
  const scan = pool.scan
  const scanText = scan.kind === 'none' ? t('scrubNever')
    : scan.running ? t(scan.kind === 'resilver' ? 'resilverRunning' : 'scrubRunning', { p: scan.percent ?? 0 })
    : `${t(scan.kind === 'resilver' ? 'resilver' : 'scrub')} ${scan.at ? ago(scan.at, t) : ''}${scan.errors !== null ? ` · ${t('errorsN', { n: scan.errors })}` : ''}`
  const scanOld = scan.kind === 'none' || (scan.at !== null && nowMs / 1000 - scan.at > 40 * 86400)

  return (
    <div className={`bg-surface border rounded-xl p-4 flex flex-col gap-3 ${bad || dataErrors ? 'border-yellow-400/40' : 'border-border'}`}>
      <div className="flex items-center gap-2">
        {system ? <HardDrive size={16} className="ic-storage shrink-0" /> : <Database size={16} className="ic-storage shrink-0" />}
        <span className="text-text-primary truncate text-sm font-medium">{system ? t('root') : pool.name}</span>
        {system && <span className="truncate text-xs font-mono text-text-muted">{[`ZFS ${pool.name}`, ...(system.length ? [system.join(', ')] : [])].join(' · ')}</span>}
        <span className={`ml-auto text-body px-2 py-0.5 rounded-sm border ${HEALTH_TONE[pool.health] ?? 'text-red-400 border-red-400/40 bg-red-400/5'}`}>{pool.health}</span>
      </div>
      <div>
        <div className="flex items-baseline justify-between mb-1">
          <span className="text-xl font-mono font-semibold text-text-primary">{room.total ? Math.round((room.used / room.total) * 100) : 0}%</span>
          <span className="text-xs font-mono text-text-muted">{bytes(room.used)} / {bytes(room.total)}</span>
        </div>
        <Bar used={room.used} total={room.total} />
      </div>
      <div className="space-y-1 text-xs">
        {[
          { k: 'free', label: t('free'), value: bytes(Math.max(0, room.total - room.used)), tone: 'text-text-primary' },
          ...(whole ? [{ k: 'raw', label: t('raw'), value: bytes(pool.size), tone: 'text-text-muted' }] : []),
          { k: 'frag', label: t('frag'), value: `${pool.frag}%`, tone: pool.frag >= 50 ? 'text-yellow-400' : 'text-text-primary' },
          ...(pool.dedup > 1 ? [{ k: 'dedup', label: t('dedup'), value: `${pool.dedup.toFixed(2)}×`, tone: 'text-text-primary' }] : []),
          { k: 'check', label: t('check'), value: scanText, tone: scan.errors ? 'text-red-400' : scanOld ? 'text-yellow-400' : 'text-text-primary', title: scan.text },
          ...(io ? [
            { k: 'read', label: t('read'), value: rate(io.readBps, 'bytes'), tone: 'text-text-primary' },
            { k: 'write', label: t('write'), value: rate(io.writeBps, 'bytes'), tone: 'text-text-primary' },
          ] : []),
        ].map(r => (
          <div key={r.k} className="flex items-center justify-between gap-3">
            <span className="text-text-muted flex items-center gap-1 text-xs">
              {r.k === 'read' && <ArrowDownToLine size={12} style={{ color: READ }} />}
              {r.k === 'write' && <ArrowUpFromLine size={12} style={{ color: WRITE }} />}
              {r.label}
            </span>
            <span className={`font-mono truncate ${r.tone}`} title={'title' in r ? r.title : undefined}>{r.value}</span>
          </div>
        ))}
      </div>
      {(bad || dataErrors) && (
        <div className="text-body text-yellow-400 flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{dataErrors ? pool.errors : t('vdevProblem')}</div>
      )}
      <PoolStorages items={storages} whole={whole?.storage} usable={room.total} />
    </div>
  )
}

function IoChart() {
  const t = useTranslations('dashboard.storage')
  const { range, setRange } = useChartRange()
  const [view, setView] = useState<View>('pools')
  const [metric, setMetric] = useState<Metric>('bytes')
  const [d, setD] = useState<IoResp | null>(null)
  // on an agent's dashboard the disks are that server's, not this installation's
  const server = useAggOverride()?.serverId
  useEffect(() => {
    try { const v = localStorage.getItem('dash.storage.view'); if (v === 'pools' || v === 'vdevs') queueMicrotask(() => setView(v)) } catch { /* default */ }
  }, [])
  usePolling(async (alive) => {
    const r = await fetch(`/api/agg/storage-io?range=${range}&metric=${metric}&view=${view}${server ? `&server=${encodeURIComponent(server)}` : ''}`)
    if (r.ok) { const j = await r.json(); if (alive()) setD(j) }
  }, 5_000, [range, metric, view, server])
  const pick = (v: View) => { setView(v); setD(null); try { localStorage.setItem('dash.storage.view', v) } catch { /* ignore */ } }
  const last = d?.data[d.data.length - 1] ?? {}

  // short axis ticks ("58K", "1.2M") — the unit is in the header switch, long labels did not fit the axis
  const tick = (v: number) => (v >= 1024 ** 2 ? `${(v / 1024 ** 2).toFixed(v >= 10 * 1024 ** 2 ? 0 : 1)}M` : v >= 1024 ? `${Math.round(v / 1024)}k` : `${Math.round(v)}`)
  const axis = { tick: { fontSize: 11, fill: 'rgb(var(--text-muted))' }, axisLine: false, tickLine: false }
  const tip = { contentStyle: { background: 'rgb(var(--surface))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }, labelFormatter: (v: unknown) => new Date(Number(v) * 1000).toLocaleString(), formatter: (v: number) => rate(v, metric) }

  // a server nobody measures the disks of (a Proxmox read over its API): an empty chart would read as idle disks
  if (server && d && d.data.length === 0) return null
  return (
    <div className="min-w-0 bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 flex-wrap mb-3">
        <Activity size={16} className="ic-storage" />
        <span className="text-text-primary  text-sm font-medium">{t('io')}</span>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          <Segmented options={[{ value: 'pools', label: t('viewPools') }, { value: 'vdevs', label: t('viewVdevs') }]} value={view} onChange={(v: View) => pick(v)} />
          <Segmented options={[{ value: 'bytes', label: 'MB/s' }, { value: 'iops', label: 'IOPS' }]} value={metric} onChange={(v: Metric) => setMetric(v)} />
          <ChartRangePicker range={range} setRange={setRange} />
        </div>
      </div>
      {!d ? <div className="text-xs text-text-muted py-10 text-center">…</div>
        : d.groups.length === 0 ? <div className="text-xs text-text-muted py-10 text-center">{t('noIo')}</div>
        : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {d.groups.map((g, i) => (
              // the last of an odd number takes the whole row: half of it would stay empty
              <div key={g.key} className={`${i === d.groups.length - 1 && i % 2 === 0 ? 'lg:col-span-2' : ''} rounded-lg border border-border/60 bg-background/30 p-3`}>
                <div className="flex items-center gap-3 mb-1 text-body">
                  <span className="font-mono text-text-primary truncate">{g.label}</span>
                  <span className="ml-auto flex items-center gap-1 font-mono" style={{ color: READ }}><ArrowDownToLine size={12} />{rate(last[`${g.key}:read`] ?? 0, metric)}</span>
                  <span className="flex items-center gap-1 font-mono" style={{ color: WRITE }}><ArrowUpFromLine size={12} />{rate(last[`${g.key}:write`] ?? 0, metric)}</span>
                </div>
                <div className="h-36">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={d.data} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
                      <CartesianGrid stroke="rgb(var(--border))" strokeOpacity={0.4} vertical={false} />
                      <XAxis dataKey="ts" tickFormatter={fmtRangeTick(range)} minTickGap={40} {...axis} />
                      <YAxis tickFormatter={tick} width={44} {...axis} />
                      <Tooltip {...tip} />
                      <Area dataKey={`${g.key}:read`} name={t('read')} stroke={READ} fill={READ} fillOpacity={0.15} strokeWidth={1.3} isAnimationActive={false} />
                      <Area dataKey={`${g.key}:write`} name={t('write')} stroke={WRITE} fill={WRITE} fillOpacity={0.15} strokeWidth={1.3} isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ))}
          </div>
        )}
    </div>
  )
}

export default function StorageSection() {
  const t = useTranslations('dashboard.storage')
  const layout = useAggEntry<StorageLayout | null>('normal.storageLayout')
  const io = useAggEntry<Record<string, PoolIo>>('normal.poolIo').data ?? {}
  const l = layout.data
  // exists && no data — the collector ran and found no platform to read; only a key that never arrived is still loading
  if (!l) return <div className="bg-surface border border-border rounded-xl p-4 sm:p-5 text-xs text-text-muted text-center">{layout.error ?? (layout.exists ? t('noData') : t('loading'))}</div>
  // storages not on the root and not on any pool (NFS, other LVM groups…) — a card of their own
  const known = (s: StorageLayout['storages'][number]) => s.on === 'root' || l.pools.some(p => s.on === `zfs:${p.name}`) || (l.root.kind === 'lvm' && s.on === `lvm:${l.root.name}`)
  const other = l.storages.filter(s => !known(s))
  // the system on a ZFS pool: that pool's card is its card
  const rootPool = l.root.kind === 'zfs' ? l.pools.find(p => p.name === l.root.name) : undefined
  const cards = (rootPool ? 0 : 1) + l.pools.length + (other.length ? 1 : 0)
  return (
    // one pool, or one disk: it stands beside its own chart. More of them take a row of up to three, the chart goes under.
    <div className={cards === 1 ? 'grid grid-cols-1 gap-4 lg:grid-cols-[minmax(18rem,1fr)_minmax(0,2fr)] [&>*:only-child]:col-span-full' : 'space-y-4'}>
      {/* two cards share the whole width, and four stand two by two: a hole in the row would stay empty */}
      <div className={cards === 1 ? 'grid min-w-0' : `grid grid-cols-1 gap-4 md:grid-cols-2 ${cards > 2 && cards !== 4 ? 'xl:grid-cols-3' : ''}`}>
        {!rootPool && <RootCard layout={l} />}
        {[...l.pools].sort((a, b) => Number(b === rootPool) - Number(a === rootPool)).map(p => (
          <PoolCard key={p.name} pool={p} io={io[p.name]} system={p === rootPool ? l.root.devices : undefined}
            storages={l.storages.filter(s => s.on === `zfs:${p.name}` || (p === rootPool && s.on === 'root'))} />
        ))}
        {other.length > 0 && (
          <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-3">
            <div className="flex items-center gap-2">
              <HardDrive size={16} className="ic-storage" />
              <span className="text-text-primary  text-sm font-medium">{t('otherStorages')}</span>
            </div>
            <StorageList items={other} />
          </div>
        )}
      </div>
      <IoChart />
    </div>
  )
}
