'use client'

// Disk temperature over time — next to the SMART table. The range is shared across the Dashboard (RangeContext).

import InfoHint from '@/components/InfoHint'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts'
import { Thermometer } from 'lucide-react'
import { DISTINCT_COLORS } from '@/lib/chartColors'
import { useChartRange, ChartRangePicker, fmtRangeTick, RANGE_POLL_MS } from './RangeContext'
import { usePolling } from '@/lib/usePolling'
import { useAggOverride } from '@/lib/aggOverride'

const COLORS = DISTINCT_COLORS
interface Resp { series: string[]; data: Record<string, number>[] }

export default function DiskTempChart() {
  const tuH = useTranslations('ui')
  const tu = useTranslations('ui')
  const { range, setRange } = useChartRange()
  const [d, setD] = useState<Resp | null>(null)
  const [err, setErr] = useState(false)
  // on an agent's dashboard the disks are that server's, not this installation's
  const server = useAggOverride()?.serverId

  usePolling(async (alive) => {
    try {
      const r = await fetch(`/api/agg/disk-temp-history?range=${range}${server ? `&server=${encodeURIComponent(server)}` : ''}`)
      if (!r.ok) throw new Error(String(r.status))
      const j = await r.json()
      if (alive()) { setD(j); setErr(false) }
    } catch { if (alive()) setErr(true) }
  }, RANGE_POLL_MS[range], [range, server])

  const last = d?.data[d.data.length - 1]
  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col">
      <div className="flex items-center gap-2 mb-3">
        <Thermometer size={16} className="ic-thermal" />
        <span className="text-text-primary  text-sm font-medium">{tu('dash.diskTemp')}</span>
        <InfoHint text={tuH('hint.diskTemp')} />
        <span className="ml-auto"><ChartRangePicker range={range} setRange={setRange} /></span>
      </div>
      {!d ? <div className="text-xs text-text-muted py-8 text-center">{err ? tu('dash.noData') : tu('loading')}</div> : (
        <>
          <div className="flex-1 min-h-[180px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={d.data} margin={{ top: 4, right: 6, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="rgb(var(--border))" strokeOpacity={0.4} vertical={false} />
                <XAxis dataKey="ts" tickFormatter={fmtRangeTick(range)} tick={{ fontSize: 11, fill: 'rgb(var(--text-muted))' }} minTickGap={40} axisLine={false} tickLine={false} />
                {/* Y scale from the data with a 2 degree margin, so the lines do not stick to the edges */}
                <YAxis domain={[(min: number) => Math.floor(min - 2), (max: number) => Math.ceil(max + 2)]} tick={{ fontSize: 11, fill: 'rgb(var(--text-muted))' }} axisLine={false} tickLine={false} unit="°" allowDecimals={false} />
                <Tooltip contentStyle={{ background: 'rgb(var(--surface))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }}
                  labelFormatter={v => new Date(Number(v) * 1000).toLocaleString()} formatter={(v: number) => `${v} °C`} />
                {d.series.map((s, i) => <Line key={s} type="monotone" dataKey={s} stroke={COLORS[i % COLORS.length]} strokeWidth={1.5} dot={false} isAnimationActive={false} connectNulls />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-2 text-body">
            {d.series.map((s, i) => (
              <div key={s} className="flex items-center gap-1.5 min-w-0">
                <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                <span className="truncate text-text-muted text-xs">{s}</span>
                <span className="ml-auto font-mono text-text-primary">{last?.[s] ?? '—'}°</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
