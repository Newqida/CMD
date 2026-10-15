'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { Users, Activity, Percent, Database, HardDrive } from 'lucide-react'

// Cloudflare overview-style hourly line charts — 5 cards with a big number + sparkline
// (Unique Visitors / Total Requests / Percent Cached / Total Data Served / Data Cached).
// Data: /api/cloudflare/hourly (GraphQL httpRequests1hGroups).

interface HourStat {
  ts: number
  requests: number
  cachedRequests: number
  bytes: number
  cachedBytes: number
  uniques: number
  pageViews: number
  threats: number
}
interface Resp {
  configured: boolean
  rows?: HourStat[]
}

function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n < 1000) return `${n}`
  if (n < 1_000_000) return `${(n / 1000).toFixed(2)}k`
  return `${(n / 1_000_000).toFixed(2)}M`
}
function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return '—'
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  let v = n, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(2) : v.toFixed(1)} ${units[i]}`
}
function fmtHour(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString('en-US', { hour: '2-digit', hour12: false })
}

export default function DomainMetrics() {
  const tu = useTranslations('ui')
  const [rows, setRows] = useState<HourStat[]>([])
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    const load = async () => {
      try {
        const r = await fetch('/api/cloudflare/hourly?hours=24')
        if (!r.ok) throw new Error(String(r.status))
        const j = (await r.json()) as Resp
        if (!alive) return
        if (!j.configured) { setErr('not configured'); return }
        setRows(j.rows ?? []); setErr(null)
      } catch (e: unknown) {
        setErr(e instanceof Error ? e.message : String(e))
      }
    }
    load()
    const id = setInterval(load, 30_000)
    return () => { alive = false; clearInterval(id) }
  }, [])

  if (err) return null
  if (rows.length === 0) {
    return <div className="text-text-muted text-xs">{tu('dns.hourly')}</div>
  }

  const totalReq   = rows.reduce((s, r) => s + r.requests, 0)
  const totalCache = rows.reduce((s, r) => s + r.cachedRequests, 0)
  const totalBytes = rows.reduce((s, r) => s + r.bytes, 0)
  const totalCB    = rows.reduce((s, r) => s + r.cachedBytes, 0)
  const totalUniq  = rows.reduce((s, r) => s + r.uniques, 0)
  const cachePct   = totalReq > 0 ? (totalCache / totalReq) * 100 : 0

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
      <MetricCard
        icon={<Users size={13} />}
        label={tu('dns.visitors')}
        value={fmtNumber(totalUniq)}
        rows={rows}
        selector={r => r.uniques}
      />
      <MetricCard
        icon={<Activity size={13} />}
        label={tu('dns.requests')}
        value={fmtNumber(totalReq)}
        rows={rows}
        selector={r => r.requests}
      />
      <MetricCard
        icon={<Percent size={13} />}
        label={tu('dns.cachedPct')}
        value={`${cachePct.toFixed(2)}%`}
        rows={rows}
        selector={r => r.requests > 0 ? (r.cachedRequests / r.requests) * 100 : 0}
        yFmt={n => `${n.toFixed(0)}%`}
        max={100}
      />
      <MetricCard
        icon={<Database size={13} />}
        label={tu('dns.served')}
        value={fmtBytes(totalBytes)}
        rows={rows}
        selector={r => r.bytes}
        yFmt={fmtBytes}
      />
      <MetricCard
        icon={<HardDrive size={13} />}
        label={tu('dns.cachedData')}
        value={fmtBytes(totalCB)}
        rows={rows}
        selector={r => r.cachedBytes}
        yFmt={fmtBytes}
      />
    </div>
  )
}

// ---------- MetricCard ----------

function MetricCard({ icon, label, value, rows, selector, yFmt, max }: {
  icon: React.ReactNode
  label: string
  value: string
  rows: HourStat[]
  selector: (r: HourStat) => number
  yFmt?: (n: number) => string
  max?: number
}) {
  const data = rows.map(r => selector(r))
  const maxVal = max ?? Math.max(...data, 1)
  const W = 100
  const H = 40

  // SVG path — smooth-ish polyline
  const step = data.length > 1 ? W / (data.length - 1) : 0
  const points = data.map((d, i) => {
    const x = i * step
    const y = H - (d / maxVal) * H
    return `${x.toFixed(2)},${y.toFixed(2)}`
  })
  const path = `M ${points.join(' L ')}`
  const areaPath = `${path} L ${W},${H} L 0,${H} Z`

  const lastVal = data[data.length - 1] ?? 0
  const prevVal = data[data.length - 2] ?? lastVal
  const delta = lastVal - prevVal
  void delta

  return (
    <div className="glass-card rounded-xl p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <span className="text-page-accent">{icon}</span>
        <span className="lg-mono text-[0.6875rem]">{label}</span>
      </div>
      <div className="text-2xl lg-heading text-neutral-100 tabular-nums">{value}</div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-10" preserveAspectRatio="none">
        <defs>
          <linearGradient id={`grad-${label}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))" stopOpacity="0.35" />
            <stop offset="1" stopColor="rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#grad-${label})`} />
        <path d={path} fill="none" stroke="rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b))" strokeWidth="1.2" strokeOpacity="0.9" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <div className="lg-mono text-[0.6875rem] flex justify-between" style={{ textTransform: 'none' }}>
        <span>{fmtHour(rows[0].ts)}</span>
        <span>{fmtHour(rows[rows.length - 1].ts)}</span>
      </div>
      {yFmt && <span className="sr-only">peak: {yFmt(maxVal)}</span>}
    </div>
  )
}
