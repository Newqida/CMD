'use client'

import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import { Cpu, MemoryStick, HardDrive, Server, TrendingUp, TrendingDown } from 'lucide-react'
import { Area, AreaChart, ResponsiveContainer } from 'recharts'
import { useEffect, useState } from 'react'
import { useDashRange, rangeLabel, RANGE_POLL_MS } from './RangeContext'

interface KpiHistoryPoint {
  ts: number
  cpu: number
  mem: number
  rootfs: number
}
interface KpiData {
  cpu:     { now: number; weekAgo: number }
  memUsed: { now: number; weekAgo: number }
  rootfs:  { now: number; weekAgo: number }
  history: KpiHistoryPoint[]
}

interface Props {
  running: number
  stopped: number
}

function formatBytes(bytes: number): string {
  if (!bytes) return '0 B'
  const tb = bytes / 1024 ** 4
  if (tb >= 1) return `${tb.toFixed(2)} TB`
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`
}

function trendPercent(now: number, last: number): number | null {
  if (!last || last === 0) return null
  return ((now - last) / last) * 100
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
  lastWeekValue?: string
  lastWeekLabel: string
  trend?: number | null
  trendInversed?: boolean
  accentClass: string
  iconClass: string
  rangeText: string
  sparkData: { ts: number; v: number }[]
  sparkGradientId: string
}

function KpiCard({
  label, icon: Icon, value, lastWeekValue, lastWeekLabel, trend, trendInversed,
  accentClass, iconClass, rangeText, sparkData, sparkGradientId,
}: CardProps) {
  const hasTrend = trend !== null && trend !== undefined && Number.isFinite(trend)
  const up = hasTrend && trend! > 0
  const goodDirection = trendInversed ? !up : up
  const trendColor = !hasTrend || Math.abs(trend!) < 0.5
    ? 'text-text-muted'
    : goodDirection ? 'text-accent' : 'text-red-400'

  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-text-muted text-xs flex items-center gap-1.5"><Icon size={16} className={iconClass} />{label}</span>
        <span className="text-text-muted text-[0.6875rem] font-mono">{rangeText}</span>
      </div>
      <p className={`text-3xl font-bold font-mono ${accentClass}`}>{value}</p>
      <Sparkline data={sparkData} strokeClass={accentClass} gradientId={sparkGradientId} />
      {lastWeekValue !== undefined && (
        <div className="flex items-center gap-2 text-xs">
          <span className="text-text-muted">{lastWeekLabel}: <span className="font-mono">{lastWeekValue}</span></span>
          {hasTrend && Math.abs(trend!) >= 0.5 && (
            <span className={`flex items-center gap-0.5 font-mono ${trendColor}`}>
              {up ? <TrendingUp size={11} /> : <TrendingDown size={11} />}
              {Math.abs(trend!).toFixed(1)}%
            </span>
          )}
          {hasTrend && Math.abs(trend!) < 0.5 && (
            <span className="text-text-muted font-mono">≈</span>
          )}
        </div>
      )}
    </div>
  )
}

export default function KpiCards({ running, stopped }: Props) {
  const t = useTranslations('dashboard.kpi')
  const kpi = useAggEntry<KpiData>('normal.kpi').data

  const total = running + stopped
  const cpuTrend     = kpi ? trendPercent(kpi.cpu.now, kpi.cpu.weekAgo) : null
  const memTrend     = kpi ? trendPercent(kpi.memUsed.now, kpi.memUsed.weekAgo) : null
  const rootfsTrend  = kpi ? trendPercent(kpi.rootfs.now, kpi.rootfs.weekAgo) : null

  // sparklines follow the shared Dashboard range; until the history arrives — 24 h from the collector
  const { range } = useDashRange()
  const [hist, setHist] = useState<{ range: string; history: KpiHistoryPoint[] } | null>(null)
  useEffect(() => {
    let dead = false
    const load = () => fetch(`/api/agg/kpi-history?range=${range}`)
      .then(r => (r.ok ? r.json() : Promise.reject()))
      .then(j => { if (!dead) setHist(j) })
      .catch(() => {})
    void load()
    const id = setInterval(load, RANGE_POLL_MS[range])
    return () => { dead = true; clearInterval(id) }
  }, [range])
  const fresh = hist?.range === range
  const history = fresh ? hist!.history : kpi?.history ?? []
  const rangeText = fresh ? rangeLabel(range) : '24h'

  const cpuSpark    = history.map(p => ({ ts: p.ts, v: p.cpu    }))
  const memSpark    = history.map(p => ({ ts: p.ts, v: p.mem    }))
  const rootfsSpark = history.map(p => ({ ts: p.ts, v: p.rootfs }))

  return (
    <div className="kpi-hero-band grid grid-cols-2 gap-3 lg:grid-cols-4">
      {/* CT/VM — Proxmox API; no sparkline needed (the running count does not oscillate). */}
      <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <span className="text-text-muted text-xs flex items-center gap-1.5"><Server size={16} className="ic-compute" />{t('ctVm')}</span>
        </div>
        <div className="flex items-baseline gap-2">
          <p className="text-3xl font-bold font-mono text-accent">{running}</p>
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
        <div className="flex items-center gap-2 text-xs">
          <span className="text-text-muted flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-accent" /> {running} {t('running')}
          </span>
          <span className="text-text-muted flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-text-muted" /> {stopped} {t('stopped')}
          </span>
        </div>
      </div>

      <KpiCard
        label={t('cpuAvg')}
        lastWeekLabel={t('lastWeek')}
        icon={Cpu}
        iconClass="ic-compute"
        rangeText={rangeText}
        value={kpi ? `${kpi.cpu.now.toFixed(1)}%` : '—'}
        lastWeekValue={kpi ? `${kpi.cpu.weekAgo.toFixed(1)}%` : undefined}
        trend={cpuTrend}
        trendInversed
        accentClass="text-secondary"
        sparkData={cpuSpark}
        sparkGradientId="kpi-spark-cpu"
      />

      <KpiCard
        label={t('ramUsed')}
        lastWeekLabel={t('lastWeek')}
        icon={MemoryStick}
        iconClass="ic-compute"
        rangeText={rangeText}
        value={kpi ? formatBytes(kpi.memUsed.now) : '—'}
        lastWeekValue={kpi ? formatBytes(kpi.memUsed.weekAgo) : undefined}
        trend={memTrend}
        trendInversed
        accentClass="text-secondary"
        sparkData={memSpark}
        sparkGradientId="kpi-spark-mem"
      />

      <KpiCard
        label={t('storage')}
        lastWeekLabel={t('lastWeek')}
        icon={HardDrive}
        iconClass="ic-storage"
        rangeText={rangeText}
        value={kpi ? formatBytes(kpi.rootfs.now) : '—'}
        lastWeekValue={kpi ? formatBytes(kpi.rootfs.weekAgo) : undefined}
        trend={rootfsTrend}
        trendInversed
        accentClass="text-secondary"
        sparkData={rootfsSpark}
        sparkGradientId="kpi-spark-rootfs"
      />
    </div>
  )
}
