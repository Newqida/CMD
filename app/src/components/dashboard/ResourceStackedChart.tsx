'use client'

import { useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
import { CHART_COLORS } from '@/lib/chartColors'
import { useDashRange, RANGE_HOURS, RANGE_POLL_MS } from './RangeContext'
import { useEffect, useMemo, useState } from 'react'
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, Legend,
} from 'recharts'
import { Activity, Cpu, MemoryStick } from 'lucide-react'

interface PromSample { ts: number; value: number }
interface PromSeries { labels: Record<string, string>; samples: PromSample[] }

type Metric = 'cpu' | 'mem'


// series colours — from the theme (lib/chartColors.ts)
const COLORS = CHART_COLORS

interface ChartPoint {
  ts: number
  [instance: string]: number
}

function toChartData(series: PromSeries[]): { data: ChartPoint[]; instances: string[] } {
  // Union of all timestamps across all series; for every ts collect the value of every instance.
  const byTs = new Map<number, ChartPoint>()
  const instances: string[] = []
  for (const s of series) {
    const inst = s.labels.instance ?? 'unknown'
    if (!instances.includes(inst)) instances.push(inst)
    for (const sample of s.samples) {
      if (!byTs.has(sample.ts)) byTs.set(sample.ts, { ts: sample.ts })
      byTs.get(sample.ts)![inst] = sample.value
    }
  }
  const data = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts)
  return { data, instances }
}

function formatShortTime(ts: number, hours: number): string {
  const d = new Date(ts * 1000)
  // more than a day — the date; otherwise HH:MM
  if (hours > 24) {
    const day = d.getDate().toString().padStart(2, '0')
    const mon = (d.getMonth() + 1).toString().padStart(2, '0')
    return `${day}.${mon}`
  }
  const hm = `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`
  // up to and including 15 minutes the axis needs seconds
  return hours <= 0.25 ? `${hm}:${d.getSeconds().toString().padStart(2, '0')}` : hm
}

function formatBytes(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '0 B'
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  return `${(bytes / 1024 ** 2).toFixed(0)} MB`
}

export default function ResourceStackedChart() {
  const tuH = useTranslations('ui')
  const [series, setSeries] = useState<PromSeries[]>([])
  const [loading, setLoading] = useState(true)
  const [metric, setMetric] = useState<Metric>('cpu')
  const { range } = useDashRange()
  const hours = RANGE_HOURS[range]

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    const fetchData = async () => {
      try {
        const res = await fetch(`/api/agg/history?metric=${metric}&hours=${hours}`)
        const json = await res.json()
        if (!cancelled) setSeries(json.series ?? [])
      } catch {} finally {
        if (!cancelled) setLoading(false)
      }
    }
    fetchData()
    const t = setInterval(fetchData, RANGE_POLL_MS[range])
    return () => { cancelled = true; clearInterval(t) }
  }, [metric, hours, range])

  const { data, instances } = useMemo(() => toChartData(series), [series])

  const isMem = metric === 'mem'
  const valueFormatter = (v: number): string =>
    isMem ? formatBytes(v) : `${v.toFixed(1)}%`
  const axisFormatter = (v: number): string =>
    isMem ? `${(v / 1024 ** 3).toFixed(0)}G` : `${v.toFixed(0)}%`

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
        <div className="flex items-center gap-2">
          <Activity size={16} className="ic-compute" />
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
            {tuH('dash.resUsage')}
          </span>
          <InfoHint text={tuH('hint.usage')} />
          <span className="text-text-muted text-xs">
            — {isMem ? tuH('dash.resMem') : tuH('dash.resCpu')}
          </span>
        </div>

        <div className="flex items-center gap-3">
          {/* Metric toggle */}
          <div className="flex items-center gap-1 text-xs">
            <button
              type="button"
              onClick={() => setMetric('cpu')}
              className={`px-2 py-0.5 rounded transition-colors flex items-center gap-1 ${
                metric === 'cpu'
                  ? 'bg-accent/15 text-accent border border-accent/30'
                  : 'text-text-muted hover:text-text-primary border border-transparent'
              }`}
            >
              <Cpu size={11} /> CPU
            </button>
            <button
              type="button"
              onClick={() => setMetric('mem')}
              className={`px-2 py-0.5 rounded transition-colors flex items-center gap-1 ${
                metric === 'mem'
                  ? 'bg-accent/15 text-accent border border-accent/30'
                  : 'text-text-muted hover:text-text-primary border border-transparent'
              }`}
            >
              <MemoryStick size={11} /> {tuH('dash.memShort')}
            </button>
          </div>

        </div>
      </div>

      <div className="w-full h-72">
        {loading && instances.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center">
            <span className="text-text-muted text-xs">{tuH('loading')}</span>
          </div>
        ) : instances.length === 0 ? (
          <div className="w-full h-full flex items-center justify-center">
            <span className="text-text-muted text-xs">
              {tuH('dash.promNoData')}
            </span>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
              <defs>
                {instances.map((inst, i) => (
                  <linearGradient
                    key={inst}
                    id={`grad-${inst.replace(/[^a-z0-9]/gi, '_')}`}
                    x1="0" y1="0" x2="0" y2="1"
                  >
                    <stop offset="0%" stopColor={COLORS[i % COLORS.length]} stopOpacity={0.55} />
                    <stop offset="100%" stopColor={COLORS[i % COLORS.length]} stopOpacity={0.05} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid stroke="rgb(var(--border))" strokeDasharray="3 3" />
              <XAxis
                dataKey="ts"
                tickFormatter={(ts: number) => formatShortTime(ts, hours)}
                stroke="rgb(var(--text-muted))"
                fontSize={11}
                minTickGap={40}
              />
              <YAxis
                stroke="rgb(var(--text-muted))"
                fontSize={11}
                tickFormatter={axisFormatter}
                domain={[0, 'auto']}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgb(var(--surface))',
                  border: '1px solid rgb(var(--border))',
                  borderRadius: 4,
                  fontSize: 12,
                }}
                labelFormatter={(ts: number) => formatShortTime(ts, hours)}
                formatter={(value: number) => valueFormatter(value)}
              />
              <Legend
                wrapperStyle={{ fontSize: 11, paddingTop: 8 }}
                iconType="square"
              />
              {instances.map((inst, i) => (
                <Area
                  key={inst}
                  type="monotone"
                  dataKey={inst}
                  stackId="all"
                  stroke={COLORS[i % COLORS.length]}
                  strokeWidth={1.5}
                  fill={`url(#grad-${inst.replace(/[^a-z0-9]/gi, '_')})`}
                  isAnimationActive={false}
                  name={inst}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  )
}
