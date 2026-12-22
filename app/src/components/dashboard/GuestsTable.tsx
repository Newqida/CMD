'use client'

// Containers and VMs of the node — one row per machine, straight from Proxmox (no Prometheus needed):
// name (link to /infrastructure/<vmid>), state, CPU with the last hour sparkline, RAM, disk, network and disk I/O.
// Current values: normal.guests. Sparkline and rates: slow.guestRrd (Proxmox RRD, 1-minute averages; on the page of a
// server read by a collector, its guests' own counters — lib/guestLoad.ts).
// The Proxmox host itself is not in the list — its load is on the node card above.

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Box, Monitor, ArrowDown, ArrowUp, ChevronUp, ChevronDown } from 'lucide-react'
import { useAggOverride } from '@/lib/aggOverride'
import GuestPowerButtons from './GuestPowerButtons'
import InfoHint from '@/components/InfoHint'
import { useAggEntry } from '@/lib/useAggEntry'

interface Guest {
  vmid: number
  name: string
  type: 'qemu' | 'lxc'
  status: 'running' | 'stopped'
  cpu?: number
  cpus?: number
  mem?: number
  maxmem?: number
  disk?: number
  maxdisk?: number
  uptime?: number
}
interface RrdPoint { ts: number; cpu: number; netin?: number; netout?: number; diskread?: number; diskwrite?: number }

type SortKey = 'name' | 'cores' | 'cpu' | 'mem' | 'disk' | 'net' | 'io'

function bytes(b: number, digits = 1): string {
  if (!b || !Number.isFinite(b)) return '0'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++ }
  return `${b.toFixed(b >= 100 || i === 0 ? 0 : digits)} ${u[i]}`
}
const rate = (b: number | null) => (b === null ? '—' : `${bytes(b)}/s`)

function uptime(sec: number): string {
  if (!sec) return ''
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600)
  return d ? `${d}d ${h}h` : h ? `${h}h ${Math.floor((sec % 3600) / 60)}m` : `${Math.floor(sec / 60)}m`
}

// light inline sparkline: one polyline per row instead of a chart component
function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <svg className="w-16 h-5" />
  const max = Math.max(...values, 0.01)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 64},${20 - (v / max) * 18 - 1}`).join(' ')
  return (
    <svg viewBox="0 0 64 20" className="w-16 h-5 text-secondary" preserveAspectRatio="none">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="1.3" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Bar({ frac }: { frac: number }) {
  const tone = frac >= 0.9 ? 'bg-red-400' : frac >= 0.75 ? 'bg-yellow-400' : 'bg-secondary'
  return (
    <div className="h-1 w-full bg-hover/10 rounded-full overflow-hidden">
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(100, frac * 100)}%` }} />
    </div>
  )
}

// a stable empty value: `?? {}` would be a new object every render and recompute the table memo
const NO_RRD: Record<string, RrdPoint[]> = {}

export default function GuestsTable() {
  const t = useTranslations('dashboard.guests')
  const override = useAggOverride()
  const ti = useTranslations('infrastructure')
  const guests = useAggEntry<Guest[]>('normal.guests').data
  const rrd = useAggEntry<Record<string, RrdPoint[]>>('slow.guestRrd').data ?? NO_RRD
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'cpu', desc: true })

  const rows = useMemo(() => (guests ?? []).map(g => {
    const pts = rrd[g.vmid] ?? []
    const last = pts[pts.length - 1]
    const on = g.status === 'running'
    return {
      g, on,
      cpu: on ? (g.cpu ?? 0) * 100 : 0,
      memFrac: g.maxmem ? (g.mem ?? 0) / g.maxmem : 0,
      diskFrac: g.maxdisk && g.disk ? g.disk / g.maxdisk : 0,
      // null — nobody has counted it, which is not the same as an idle machine
      netIn: on ? last?.netin ?? null : null,
      netOut: on ? last?.netout ?? null : null,
      ioR: on ? last?.diskread ?? null : null,
      ioW: on ? last?.diskwrite ?? null : null,
      spark: pts.map(p => p.cpu * 100),
    }
  }), [guests, rrd])

  const sorted = useMemo(() => {
    const val = (r: (typeof rows)[number]): number | string => {
      switch (sort.key) {
        case 'name': return r.g.name.toLowerCase()
        case 'cores': return r.g.cpus ?? 0
        case 'cpu': return r.cpu
        case 'mem': return r.g.mem ?? 0
        case 'disk': return r.g.disk ?? 0
        case 'net': return (r.netIn ?? 0) + (r.netOut ?? 0)
        case 'io': return (r.ioR ?? 0) + (r.ioW ?? 0)
      }
    }
    return rows.slice().sort((a, b) => {
      if (a.on !== b.on) return a.on ? -1 : 1            // stopped machines always at the bottom
      const x = val(a), y = val(b)
      const c = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
      return sort.desc ? -c : c
    })
  }, [rows, sort])


  // another machine's dashboard: its guests have no page here, and the power buttons go in the row
  const other = override !== null
  const cols = other && override.mayControl ? 8 : 7

  return (
    <div className="bg-surface border border-border rounded-xl">
      <div className="px-4 pt-3 pb-1 flex items-center gap-2">
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <InfoHint text={t('hint')} />
        {guests && <span className="ml-auto text-xs text-text-muted">{t('count', { running: rows.filter(r => r.on).length, total: rows.length })}</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead className="text-text-muted text-xs">
            <tr className="border-b border-border">
              <Th sort={sort} onSort={setSort} k="name" className="text-left pl-4">{t('name')}</Th>
              <Th sort={sort} onSort={setSort} k="cores" className="text-center">{t('cores')}</Th>
              <Th sort={sort} onSort={setSort} k="cpu" className="text-center">CPU</Th>
              <Th sort={sort} onSort={setSort} k="mem" className="text-center">RAM</Th>
              <Th sort={sort} onSort={setSort} k="disk" className="text-center hidden md:table-cell">{t('disk')}</Th>
              <Th sort={sort} onSort={setSort} k="net" className="text-center hidden lg:table-cell">{t('net')}</Th>
              <Th sort={sort} onSort={setSort} k="io" className="text-center hidden xl:table-cell pr-4">{t('io')}</Th>
              {cols === 8 && <th className="font-normal px-3 py-2 pr-4 text-right">{t('actions')}</th>}
            </tr>
          </thead>
          <tbody>
            {guests === null && <tr><td colSpan={cols} className="px-4 py-4 text-text-muted text-xs">…</td></tr>}
            {/* an empty table under its own headers reads as a glitch; say what it is waiting for */}
            {guests !== null && sorted.length === 0 && (
              <tr><td colSpan={cols} className="px-4 py-6 text-center text-text-muted text-xs">{ti('table.none')}</td></tr>
            )}
            {sorted.map(({ g, on, cpu, memFrac, diskFrac, netIn, netOut, ioR, ioW, spark }) => (
              <tr key={g.vmid} className={`border-b border-border/40 last:border-0 ${on ? '' : 'opacity-50'}`}>
                <td className="px-3 py-2 pl-4">
                  {(() => {
                    const inner = <>
                      {g.type === 'lxc' ? <Box size={14} className="ic-compute shrink-0" /> : <Monitor size={14} className="ic-compute shrink-0" />}
                      <span className="text-text-muted font-mono w-8 shrink-0 text-xs">{g.vmid}</span>
                      <span className="text-text-primary font-medium truncate group-hover:text-accent transition-colors">{g.name}</span>
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${on ? 'bg-accent' : 'bg-text-muted'}`} />
                      <span className="text-text-muted font-mono hidden sm:inline text-xs">{on ? uptime(g.uptime ?? 0) : t('stopped')}</span>
                    </>
                    // another server's guest opens on that server's own guest page
                    const href = other ? `/servers/${encodeURIComponent(override.serverId)}/guests/${g.vmid}` : `/infrastructure/${g.vmid}`
                    return <Link href={href} className="flex items-center gap-2 group min-w-0">{inner}</Link>
                  })()}
                </td>
                <td className="px-3 py-2 text-center font-mono text-text-primary">{g.cpus ?? '—'}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-center gap-2">
                    <span className="font-mono text-text-primary w-12 text-right">{on ? `${cpu.toFixed(1)}%` : '—'}</span>
                    <Spark values={spark} />
                  </div>
                </td>
                <td className="px-3 py-2 min-w-36">
                  <div className="font-mono text-center"><span className="text-text-primary">{on ? bytes(g.mem ?? 0) : '—'}</span><span className="text-text-muted text-xs"> / {bytes(g.maxmem ?? 0, 0)}</span></div>
                  {on && <Bar frac={memFrac} />}
                </td>
                <td className="px-3 py-2 min-w-36 hidden md:table-cell">
                  <div className="font-mono text-center">
                    {g.disk ? <><span className="text-text-primary">{bytes(g.disk)}</span><span className="text-text-muted text-xs"> / {bytes(g.maxdisk ?? 0, 0)}</span></>
                      : <span className="text-text-muted text-xs">{g.maxdisk ? bytes(g.maxdisk, 0) : '—'}</span>}
                  </div>
                  {g.disk ? <Bar frac={diskFrac} /> : null}
                </td>
                <td className="px-3 py-2 hidden lg:table-cell">
                  <div className="flex items-center justify-center gap-3 font-mono text-text-muted text-xs">
                    <span className="flex items-center gap-0.5"><ArrowDown size={12} className="text-accent" />{rate(netIn)}</span>
                    <span className="flex items-center gap-0.5"><ArrowUp size={12} className="text-secondary" />{rate(netOut)}</span>
                  </div>
                </td>
                <td className="px-3 py-2 pr-4 hidden xl:table-cell">
                  <div className="flex items-center justify-center gap-3 font-mono text-text-muted text-xs">
                    <span>R {rate(ioR)}</span>
                    <span>W {rate(ioW)}</span>
                  </div>
                </td>
                {cols === 8 && override && (
                  <td className="px-3 py-2 pr-4">
                    <GuestPowerButtons serverId={override.serverId} vmid={g.vmid} name={g.name} running={on} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// sortable column header: a click sorts by the column, a second click flips the direction
function Th({ k, sort, onSort, children, className = '' }: {
  k: SortKey; sort: { key: SortKey; desc: boolean }; onSort: (f: (s: { key: SortKey; desc: boolean }) => { key: SortKey; desc: boolean }) => void
  children: React.ReactNode; className?: string
}) {
  return (
    <th className={`font-normal px-3 py-2 ${className}`}>
      <button type="button" onClick={() => onSort(s => ({ key: k, desc: s.key === k ? !s.desc : k !== 'name' }))}
        className={`inline-flex items-center gap-0.5 hover:text-text-primary ${sort.key === k ? 'text-text-primary' : ''}`}>
        {children}
        {sort.key === k && (sort.desc ? <ChevronDown size={12} /> : <ChevronUp size={12} />)}
      </button>
    </th>
  )
}
