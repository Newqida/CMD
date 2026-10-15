'use client'

import { useInventory } from '@/hooks/useInventory'
import { useDashRange, RANGE_POLL_MS, type DashRange } from './RangeContext'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip,
} from 'recharts'
import { Activity, ArrowDownToLine, ArrowUpFromLine } from 'lucide-react'

type Range  = DashRange
type Metric = 'bytes' | 'iops'

interface HistRow { ts: number; [key: string]: number }
interface HistResp {
  data: HistRow[]
  series: string[]
  range: Range
  metric: Metric
}

// Read = cyan, write = accent green. Слабо контрастны как в старом
// DiskIOChart (обе линии — cool tones), различаются только оттенком.
const READ_COLOR  = 'var(--chart-2)'
const WRITE_COLOR = 'var(--chart-1)'

function fmtBytes(v: number): string {
  if (!v || !Number.isFinite(v)) return '0 B/s'
  const mb = v / (1024 * 1024)
  if (mb >= 1)   return `${mb.toFixed(1)} MB/s`
  const kb = v / 1024
  if (kb >= 1)   return `${kb.toFixed(0)} KB/s`
  return `${v.toFixed(0)} B/s`
}
function fmtIops(v: number): string {
  if (!v || !Number.isFinite(v)) return '0'
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`
  return v.toFixed(0)
}
function fmtXTick(range: Range) {
  return (ts: number) => {
    const d = new Date(ts * 1000)
    const dd = String(d.getDate()).padStart(2, '0')
    const mm = String(d.getMonth() + 1).padStart(2, '0')
    const hh = String(d.getHours()).padStart(2, '0')
    const mi = String(d.getMinutes()).padStart(2, '0')
    const ss = String(d.getSeconds()).padStart(2, '0')
    if (range === '30s' || range === '1m' || range === '5m' || range === '15m') return `${hh}:${mi}:${ss}`
    if (range === '1h')  return `${hh}:${mi}`
    if (range === '1d')  return `${dd}.${mm} ${hh}h`
    return `${dd}.${mm}`
  }
}

function parseKey(k: string) {
  const [role, vdev, direction] = k.split(':') as [string, string, 'read' | 'write']
  return { role, vdev, direction }
}

// Метаданные для подписи каждого sub-chart'а. Ключи соответствуют `role`
// в series (первый сегмент до `:`).
const SUB_META: Record<string, { title: string; hint: string }> = {
  sda:  { title: 'sda', hint: '' },
  pool: { title: 'ZFS pool', hint: '' },
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`text-[0.6875rem] font-mono px-2 py-0.5 rounded border transition-colors ${
        active
          ? 'bg-accent/15 border-accent/40 text-accent'
          : 'bg-background border-border text-text-muted hover:text-text-primary'
      }`}
    >
      {children}
    </button>
  )
}

// Один подграф — фильтр keys по role prefix. Header показывает title +
// текущие значения read/write как inline chips (как старый DiskIOChart).
function SubChart({
  title,
  hint,
  role,
  data,
  range,
  metric,
}: {
  title: string
  hint?: string
  role: 'sda' | 'pool' | 'raidz' | 'special' | 'log' | 'cache'
  data: HistRow[]
  range: Range
  metric: Metric
}) {
  const sample = data[data.length - 1] ?? {}
  const keys = Object.keys(sample).filter(k => k !== 'ts' && k.startsWith(`${role}:`))
  const readKey  = keys.find(k => parseKey(k).direction === 'read')
  const writeKey = keys.find(k => parseKey(k).direction === 'write')
  const currentRead  = readKey  ? Number(sample[readKey])  : 0
  const currentWrite = writeKey ? Number(sample[writeKey]) : 0
  const fmtVal = metric === 'bytes' ? fmtBytes : fmtIops

  return (
    <div className="bg-background/40 border border-border/60 rounded-lg p-3 flex flex-col gap-2">
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <Activity size={11} className="text-text-muted" />
          <span className="text-text-muted text-xs uppercase tracking-wide font-mono">{title}</span>
          {hint && (
            <span className="text-text-muted/70 text-[0.6875rem] font-mono lowercase tracking-normal">
              · {hint}
            </span>
          )}
        </div>
        <div className="ml-auto flex items-center gap-3 text-xs font-mono">
          <span className="inline-flex items-center gap-1" style={{ color: READ_COLOR }}>
            <ArrowDownToLine size={11} /> {fmtVal(currentRead)}
          </span>
          <span className="inline-flex items-center gap-1" style={{ color: WRITE_COLOR }}>
            <ArrowUpFromLine size={11} /> {fmtVal(currentWrite)}
          </span>
        </div>
      </div>
      {keys.length === 0 ? (
        <div className="text-text-muted text-xs py-10 text-center">No data</div>
      ) : (
        <div className="h-52">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 5, right: 8, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id={`grad-read-${role}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%"   stopColor={READ_COLOR}  stopOpacity={0.25} />
                  <stop offset="100%" stopColor={READ_COLOR}  stopOpacity={0} />
                </linearGradient>
                <linearGradient id={`grad-write-${role}`} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%"   stopColor={WRITE_COLOR} stopOpacity={0.20} />
                  <stop offset="100%" stopColor={WRITE_COLOR} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="2 4" stroke="rgb(var(--border))" opacity={0.35} vertical={false} />
              <XAxis
                dataKey="ts"
                tickFormatter={fmtXTick(range)}
                tick={{ fill: 'rgb(var(--text-muted))', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                stroke="rgb(var(--border))"
                minTickGap={50}
              />
              <YAxis
                tickFormatter={(v: number) => fmtVal(v)}
                tick={{ fill: 'rgb(var(--text-muted))', fontSize: 10, fontFamily: 'JetBrains Mono' }}
                stroke="rgb(var(--border))"
                width={70}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: 'rgb(var(--surface))',
                  border: '1px solid rgb(var(--border))',
                  borderRadius: 6,
                  fontSize: 11,
                  fontFamily: 'JetBrains Mono',
                }}
                labelStyle={{ color: 'rgb(var(--text-muted))' }}
                labelFormatter={(ts: number) => new Date(ts * 1000).toLocaleString()}
                formatter={(val: number, name: string) => [
                  fmtVal(val),
                  parseKey(String(name)).direction === 'read' ? '↓ read' : '↑ write',
                ]}
              />
              {readKey && (
                <Area
                  type="monotone"
                  dataKey={readKey}
                  name={readKey}
                  stroke={READ_COLOR}
                  strokeWidth={2}
                  fill={`url(#grad-read-${role})`}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 4, stroke: READ_COLOR, strokeWidth: 1, fill: 'rgb(var(--bg))' }}
                />
              )}
              {writeKey && (
                <Area
                  type="monotone"
                  dataKey={writeKey}
                  name={writeKey}
                  stroke={WRITE_COLOR}
                  strokeWidth={2}
                  fill={`url(#grad-write-${role})`}
                  isAnimationActive={false}
                  dot={false}
                  activeDot={{ r: 4, stroke: WRITE_COLOR, strokeWidth: 1, fill: 'rgb(var(--bg))' }}
                />
              )}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

interface Props {
  // bare = true → рендер без своего wrapper (родитель предоставляет card).
  bare?: boolean
}

export default function VdevIOChart({ bare = false }: Props = {}) {
  const tu = useTranslations('ui')
  const { range } = useDashRange()
  // системный RAID: все его диски видны как одно устройство sda, поэтому и график один
  const sysRaid = useInventory()?.rack?.find(r => r.raid)?.raid
  const [metric, setMetric] = useState<Metric>('bytes')
  const [data,   setData]   = useState<HistResp | null>(null)
  const [error,  setError]  = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setError(null)
    const load = () => {
      fetch(`/api/agg/disk-io-history?range=${range}&metric=${metric}`)
        .then(r => r.json())
        .then(j => { if (!cancelled) setData(j) })
        .catch(e => { if (!cancelled) setError((e as Error).message) })
    }
    load()
    const timer = setInterval(load, RANGE_POLL_MS[range])
    return () => { cancelled = true; clearInterval(timer) }
  }, [range, metric])

  const Wrapper = bare
    ? ({ children }: { children: React.ReactNode }) => (
        <div className="flex flex-col gap-3">{children}</div>
      )
    : ({ children }: { children: React.ReactNode }) => (
        <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-3">
          {children}
        </div>
      )

  return (
    <Wrapper>
      <div className="flex items-center gap-2 flex-wrap">
        <Activity size={16} className="ic-storage" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {tu('dash.diskIo')}
        </span>
        <div className="ml-auto flex items-center gap-2 flex-wrap">
          <div className="flex items-center gap-1">
            <Pill active={metric === 'bytes'} onClick={() => setMetric('bytes')}>MB/s</Pill>
            <Pill active={metric === 'iops'}  onClick={() => setMetric('iops')}>IOPS</Pill>
          </div>
        </div>
      </div>

      {error && (
        <div className="text-red-400 text-xs py-4 text-center">Error: {error}</div>
      )}
      {!data && !error && (
        <div className="text-text-muted text-xs py-8 text-center">{tu('loading')}</div>
      )}

      {data && data.data.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <SubChart title={sysRaid ?? SUB_META.sda.title}  hint={sysRaid ? 'sda' : ''}  role="sda"  data={data.data} range={range} metric={metric} />
          <SubChart title={SUB_META.pool.title} hint={SUB_META.pool.hint} role="pool" data={data.data} range={range} metric={metric} />
        </div>
      )}
    </Wrapper>
  )
}
