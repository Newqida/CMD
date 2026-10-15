'use client'

// Один выбор интервала на весь Dashboard: все графики, которые умеют запрашивать историю, читают его отсюда.
// Интервалы 30s / 1m / 5m / 15m / 1h / 24h / 7d. Короткие имеют смысл, пока Prometheus опрашивает узлы не реже раза в 10 секунд.

import { createContext, useContext, useState, type ReactNode } from 'react'

export type DashRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d'
export const DASH_RANGES: DashRange[] = ['30s', '1m', '5m', '15m', '1h', '1d', '7d']
export const RANGE_HOURS: Record<DashRange, number> = { '30s': 1 / 120, '1m': 1 / 60, '5m': 1 / 12, '15m': 0.25, '1h': 1, '1d': 24, '7d': 168 }
/** как часто график перечитывает историю; не реже раза в 30 секунд */
export const RANGE_POLL_MS: Record<DashRange, number> = { '30s': 5_000, '1m': 5_000, '5m': 10_000, '15m': 15_000, '1h': 30_000, '1d': 30_000, '7d': 30_000 }
export const rangeLabel = (r: DashRange) => (r === '1d' ? '24h' : r)

const Ctx = createContext<{ range: DashRange; setRange: (r: DashRange) => void }>({ range: '1d', setRange: () => {} })

export function DashRangeProvider({ children }: { children: ReactNode }) {
  const [range, setRange] = useState<DashRange>('1d')
  return <Ctx.Provider value={{ range, setRange }}>{children}</Ctx.Provider>
}

export const useDashRange = () => useContext(Ctx)

export function RangePicker({ label }: { label: string }) {
  const { range, setRange } = useDashRange()
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <span className="text-xs text-text-muted">{label}</span>
      <div className="flex rounded-md border border-border overflow-hidden text-xs">
        {DASH_RANGES.map(r => (
          <button key={r} type="button" onClick={() => setRange(r)}
            className={`px-2.5 py-1 font-mono transition-colors ${range === r ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}>
            {rangeLabel(r)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** подпись времени на оси X под выбранный интервал */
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
