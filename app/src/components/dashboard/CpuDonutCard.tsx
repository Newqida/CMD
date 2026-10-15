'use client'

import InfoHint from '@/components/InfoHint'
import { CHART_COLORS } from '@/lib/chartColors'
import { useTranslations } from 'next-intl'
import { useEffect, useMemo, useState } from 'react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts'
import { Cpu, TrendingUp, TrendingDown } from 'lucide-react'

interface InstanceCpu {
  instance: string
  cpu: number
  cpuWeekAgo: number
}

// Same palette as ResourceStackedChart for a consistent visual language.
const COLORS = CHART_COLORS.slice(0, 10)

// The top N instances go into the donut; the rest are summed into an "Other" segment
// so the chart does not turn into confetti of 20+ tiny slices.
const TOP_N = 6

function trendPercent(now: number, last: number): number | null {
  if (!last || last === 0) return null
  return ((now - last) / last) * 100
}

interface DonutSegment {
  name:  string
  value: number
  fill:  string
}

function buildSegments(items: InstanceCpu[]): { segments: DonutSegment[]; total: number } {
  const total = items.reduce((sum, x) => sum + x.cpu, 0)
  if (items.length <= TOP_N) {
    return {
      segments: items.map((x, i) => ({
        name:  x.instance,
        value: x.cpu,
        fill:  COLORS[i % COLORS.length],
      })),
      total,
    }
  }
  const top = items.slice(0, TOP_N)
  const rest = items.slice(TOP_N)
  const restSum = rest.reduce((sum, x) => sum + x.cpu, 0)
  const segments: DonutSegment[] = top.map((x, i) => ({
    name:  x.instance,
    value: x.cpu,
    fill:  COLORS[i % COLORS.length],
  }))
  if (restSum > 0) {
    segments.push({ name: `Other (${rest.length})`, value: restSum, fill: 'rgb(var(--text-muted))' })
  }
  return { segments, total }
}

export default function CpuDonutCard() {
  const tuH = useTranslations('ui')
  const tu = useTranslations('ui')
  const { snap: normalSnap, err: aggErr } = useAgg('normal')
  const entry = pick<{ items: InstanceCpu[]; error: string | null }>(normalSnap ?? { ts: '', level: 'normal', entries: {} }, 'normal.cpuInstances')
  const items = entry?.data?.items ?? []
  const loading = !normalSnap && !aggErr
  const error = aggErr ?? entry?.data?.error ?? null

  const { segments, total } = useMemo(() => buildSegments(items), [items])

  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col">
      <div className="flex items-center gap-2 mb-3">
        <Cpu size={16} className="ic-compute" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          CPU by instance
        </span>
        <InfoHint text={tuH('hint.cpuTop')} />
      </div>

      {loading && (
        <div className="flex-1 flex items-center justify-center py-8">
          <span className="text-text-muted text-xs">Loading…</span>
        </div>
      )}

      {!loading && (error || items.length === 0) && (
        <div className="flex-1 flex items-center justify-center py-8 text-center">
          <span className="text-text-muted text-xs">
            {error ?? 'No CPU data'}
          </span>
        </div>
      )}

      {!loading && items.length > 0 && (
        <>
          {/* CPU ranking of containers and VMs: bar = share of the busiest one, value and weekly change on the right */}
          <div className="flex items-baseline gap-2 mb-3">
            <span className="text-text-primary text-2xl font-bold font-mono">{total.toFixed(0)}%</span>
            <span className="text-text-muted text-[0.75rem] uppercase tracking-wide">{tu('dash.sum')}</span>
          </div>
          <div className="space-y-2">
            {items.slice(0, 10).map((x, i) => {
              const trend = trendPercent(x.cpu, x.cpuWeekAgo)
              const significant = trend !== null && Number.isFinite(trend) && Math.abs(trend) >= 1
              const up = significant && (trend as number) > 0
              const max = Math.max(1, items[0]?.cpu ?? 1)
              return (
                <div key={x.instance}>
                  <div className="flex items-baseline gap-2 text-xs">
                    <span className="text-text-primary truncate flex-1">{x.instance}</span>
                    <span className="font-mono text-text-primary tabular-nums">{x.cpu.toFixed(1)}%</span>
                    <span className={`font-mono tabular-nums flex items-center gap-0.5 w-12 justify-end ${!significant ? 'text-text-muted/50' : up ? 'text-red-400' : 'text-accent'}`}>
                      {significant ? <>{up ? <TrendingUp size={10} /> : <TrendingDown size={10} />}{Math.abs(trend as number).toFixed(0)}%</> : '—'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-background mt-1">
                    <div className="h-1.5 rounded-full transition-all duration-700" style={{ width: `${Math.max(2, (x.cpu / max) * 100)}%`, backgroundColor: COLORS[i % COLORS.length] }} />
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
