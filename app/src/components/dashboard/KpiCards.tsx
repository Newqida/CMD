'use client'

import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import { Cpu, MemoryStick, Server } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'
import { useAggOverride } from '@/lib/aggOverride'
import { useState } from 'react'
import { useChartRange, ChartRangePicker, RANGE_POLL_MS } from './RangeContext'
import TaskHistoryCard from './TaskHistoryCard'
import { usePolling } from '@/lib/usePolling'

interface KpiHistoryPoint { ts: number; cpu: number; mem: number }
interface KpiData {
  cpu: number
  memUsed: number
  memTotal: number
  history: KpiHistoryPoint[]
}

interface Props {
  running: number
  /** false on a machine with no hypervisor CMD reads: no CT/VM tile and no task log, only what it has */
  guests?: boolean
  stopped: number
}

// Numbers arrive from the collectors over SSE: anything that is not a finite number is shown as "—"
// rather than formatted. A tile with no value is a tile; a tile that throws is a blank page.
function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const tb = bytes / 1024 ** 4
  if (tb >= 1) return `${tb.toFixed(2)} TB`
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`
}

// An inline AreaChart 40px high. No axes, no tooltip — just the shape.
// stroke = currentColor, inherited from the parent (accentClass).
interface SparkProps {
  data: { ts: number; v: number }[]
  strokeClass: string   // e.g. 'text-secondary'
  gradientId: string    // unique id for the linearGradient inside the SVG
}
function Sparkline({ data, strokeClass, gradientId }: SparkProps) {
  if (!data.length) return <div className="h-10" />
  return (
    <div className={`h-10 -mx-1 ${strokeClass}`}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 2, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%"   stopColor="currentColor" stopOpacity={0.35} />
              <stop offset="100%" stopColor="currentColor" stopOpacity={0} />
            </linearGradient>
          </defs>
          <Area
            type="monotone"
            dataKey="v"
            stroke="currentColor"
            strokeWidth={1.5}
            fill={`url(#${gradientId})`}
            isAnimationActive={false}
            dot={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

interface CardProps {
  label: string
  icon: typeof Cpu
  value: string
  suffix?: string
  accentClass: string
  iconClass: string
  metric: 'cpu' | 'mem'
  fallback: KpiHistoryPoint[]
  sparkGradientId: string
}

// a KPI tile with its own range switch (follows the master range of the Dashboard until changed)
function KpiCard({ label, icon: Icon, value, suffix, accentClass, iconClass, metric, fallback, sparkGradientId }: CardProps) {
  const { range, setRange } = useChartRange()
  const [hist, setHist] = useState<{ range: string; history: KpiHistoryPoint[] } | null>(null)
  // on an agent's dashboard the history is that server's, not this installation's
  const server = useAggOverride()?.serverId
  usePolling(async (alive) => {
    const r = await fetch(`/api/agg/kpi-history?range=${range}${server ? `&server=${encodeURIComponent(server)}` : ''}`)
    if (r.ok) { const j = await r.json(); if (alive()) setHist(j) }
  }, RANGE_POLL_MS[range], [range, server])
  // until the history of the chosen range arrives — 24 h from the collector
  const history = hist?.range === range && Array.isArray(hist.history) ? hist.history : fallback
  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-text-primary flex items-center gap-1.5 text-sm font-medium"><Icon size={16} className={iconClass} />{label}</span>
        <span className="ml-auto"><ChartRangePicker range={range} setRange={setRange} /></span>
      </div>
      <div className="flex items-baseline gap-2">
        <p className={`text-xl font-normal font-mono ${accentClass}`}>{value}</p>
        {suffix && <span className="text-text-muted text-xs font-mono">{suffix}</span>}
      </div>
      <div className="mt-auto"><Sparkline data={history.map(p => ({ ts: p.ts, v: p[metric] }))} strokeClass={accentClass} gradientId={sparkGradientId} /></div>
    </div>
  )
}

export default function KpiCards({ running, stopped, guests = true }: Props) {
  const t = useTranslations('dashboard.kpi')
  const kpi = useAggEntry<KpiData>('normal.kpi').data

  const total = running + stopped

  const cpu      = num(kpi?.cpu)
  const memUsed  = num(kpi?.memUsed)
  const memTotal = num(kpi?.memTotal)
  const fallback = Array.isArray(kpi?.history) ? kpi.history : []

  return (
    <div className={`kpi-hero-band grid grid-cols-1 gap-3 sm:grid-cols-2 ${guests ? 'lg:grid-cols-4' : ''}`}>
      {guests && <>
      {/* CT/VM — Proxmox API; no sparkline needed (the running count does not oscillate). `kpi-hero` — the one accent
          tile of the Graphite theme (themes.css) */}
      <div className="kpi-hero bg-surface border border-border rounded-xl p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-text-primary flex items-center gap-1.5 text-sm font-medium"><Server size={16} className="ic-compute" />{t('ctVm')}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <p className="text-xl font-normal font-mono text-accent">{running}</p>
          <span className="text-text-muted text-xs">/ {total}</span>
        </div>
        <div className="h-10 flex items-center">
          <div className="flex-1 h-1.5 bg-hover/5 rounded-full overflow-hidden">
            <div
              className="h-full bg-accent rounded-full"
              style={{ width: total ? `${(running / total) * 100}%` : '0%' }}
            />
          </div>
        </div>
        <div className="flex items-center gap-2 text-body">
          <span className="text-text-muted flex items-center gap-1 text-xs">
            <span className="w-1.5 h-1.5 rounded-full bg-accent" /> {running} {t('running')}
          </span>
          <span className="text-text-muted flex items-center gap-1 text-xs">
            <span className="w-1.5 h-1.5 rounded-full bg-text-muted" /> {stopped} {t('stopped')}
          </span>
        </div>
      </div>

      </>}

      <KpiCard
        label="CPU"
        icon={Cpu}
        iconClass="ic-compute"
        value={cpu === null ? '—' : `${cpu.toFixed(1)}%`}
        accentClass="text-secondary"
        metric="cpu"
        fallback={fallback}
        sparkGradientId="kpi-spark-cpu"
      />

      <KpiCard
        label="RAM"
        icon={MemoryStick}
        iconClass="ic-compute"
        value={memUsed === null ? '—' : formatBytes(memUsed)}
        suffix={memUsed !== null && memTotal ? `/ ${formatBytes(memTotal)} · ${Math.round((memUsed / memTotal) * 100)}%` : undefined}
        accentClass="text-secondary"
        metric="mem"
        fallback={fallback}
        sparkGradientId="kpi-spark-mem"
      />

      {guests && <TaskHistoryCard />}
    </div>
  )
}
