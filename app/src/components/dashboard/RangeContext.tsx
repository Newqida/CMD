'use client'

// One range choice for the whole Dashboard (the picker on top) — the master; every chart has its own picker too:
// a chart's own choice holds until the master changes, then all charts follow the master again.
// Ranges 30s / 1m / 5m / 15m / 1h / 24h / 7d. The short ones make sense while Prometheus scrapes nodes at least every 10 seconds.

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'

export type DashRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
const DASH_RANGES: DashRange[] = ['30s', '1m', '5m', '15m', '1h', '1d', '7d']
/** how often a chart re-reads its history; at least every 30 seconds */
export const RANGE_POLL_MS: Record<DashRange, number> = { '30s': 5_000, '1m': 5_000, '5m': 10_000, '15m': 15_000, '1h': 30_000, '1d': 30_000, '7d': 30_000 }
const rangeLabel = (r: DashRange) => (r === '1d' ? '24h' : r)

const Ctx = createContext<{ range: DashRange; setRange: (r: DashRange) => void }>({ range: '1d', setRange: () => {} })

export function DashRangeProvider({ children }: { children: ReactNode }) {
  const [range, setRange] = useState<DashRange>('1d')
  return <Ctx.Provider value={{ range, setRange }}>{children}</Ctx.Provider>
}

const useDashRange = () => useContext(Ctx)

/** Segmented choice — one style for every switch of the UI (ranges, views, units). */
export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: { value: T; label: string }[]; value: T; onChange: (v: T) => void; label?: (v: T) => string
}) {
  return (
    <div className="flex rounded-sm border border-border overflow-hidden text-[0.6875rem] leading-4 shrink-0">
      {options.map(o => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)}
          className={`px-1.5 py-0.5 font-mono transition-colors ${value === o.value ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}>
          {label ? label(o.value) : o.label}
        </button>
      ))}
    </div>
  )
}

const RANGE_OPTIONS = DASH_RANGES.map(r => ({ value: r, label: rangeLabel(r) }))

export function RangePicker({ label }: { label: string }) {
  const { range, setRange } = useDashRange()
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-xs text-text-muted">{label}</span>
      <Segmented options={RANGE_OPTIONS} value={range} onChange={setRange} />
    </div>
  )
}

/** A chart's own range: its choice, or the master range of the page; resets when the master changes. */
export function useChartRange(): { range: DashRange; setRange: (r: DashRange) => void } {
  const { range: master } = useDashRange()
  // the own choice remembers which master it was made under; a new master range wins over it
  const [own, setOwn] = useState<{ master: DashRange; range: DashRange } | null>(null)
  return { range: own && own.master === master ? own.range : master, setRange: (r: DashRange) => setOwn({ master, range: r }) }
}

/** The range switch in a chart header. */
export function ChartRangePicker({ range, setRange }: { range: DashRange; setRange: (r: DashRange) => void }) {
  return <Segmented options={RANGE_OPTIONS} value={range} onChange={setRange} />
}

/** X-axis time label for the selected range */
export function fmtRangeTick(range: DashRange) {
  return (ts: number) => {
    const d = new Date(ts * 1000)
    const p = (n: number) => String(n).padStart(2, '0')
    if (range === '7d') return `${p(d.getDate())}.${p(d.getMonth() + 1)}`
    if (range === '1d') return `${p(d.getHours())}:${p(d.getMinutes())}`
    if (range === '1h') return `${p(d.getHours())}:${p(d.getMinutes())}`
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`
  }
}
