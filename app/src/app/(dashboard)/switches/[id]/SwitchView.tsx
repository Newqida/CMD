'use client'

// One switch: its front with the ports that have a link, the traffic over time, and a row for every port. A click on
// a port shows that port's traffic in the chart; a second click, the whole switch again.

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowDown, ArrowLeft, ArrowUp, Network, SquareTerminal } from 'lucide-react'
import ScaleToFit from '@/components/ScaleToFit'
import PortPanel from '@/components/switches/PortPanel'
import StatusDot from '@/components/StatusDot'
import LiveFace, { hasFace } from '@/components/infrastructure/LiveFace'
import { fmtUptime } from '@/components/infrastructure/guestCard'
import { ChartRangePicker, fmtRangeTick, RANGE_POLL_MS, useChartRange } from '@/components/dashboard/RangeContext'
import { TEMPLATES } from '@/lib/devices'
import { socketsOf, socketStates } from '@/lib/switchFace'
import { usePolling } from '@/lib/usePolling'
import type { SwitchPage, SwitchPortRow, TrafficPoint } from '@/lib/switchPage'

const REFRESH_MS = 5_000
const NAMES_SHOWN = 3

/** bytes a second as a network says it: bits */
const bits = (bps: number | null): string => {
  if (bps === null) return '—'
  const b = bps * 8
  return b >= 1e9 ? `${(b / 1e9).toFixed(1)} Gb/s` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} Mb/s` : b >= 1e3 ? `${Math.round(b / 1e3)} kb/s` : `${Math.round(b)} b/s`
}
const speed = (mbps: number) => (mbps >= 1000 ? `${mbps / 1000}G` : mbps > 0 ? `${mbps}M` : '—')

export default function SwitchView({ initial, console: withConsole }: { initial: SwitchPage; /** the terminal is on, and this person may use it here */ console: boolean }) {
  const t = useTranslations('switchPage')
  const [d, setD] = useState(initial)
  const [port, setPort] = useState<number | null>(null)
  const load = async (alive: () => boolean = () => true) => {
    const r = await fetch(`/api/switches/${initial.id}`, { cache: 'no-store' })
    if (!r.ok) return
    const j = (await r.json()) as SwitchPage
    if (alive()) setD(j)
  }
  usePolling(load, REFRESH_MS, [initial.id])

  const up = d.ports.filter((p) => p.up).length
  const sum = (key: 'rxBps' | 'txBps') => (d.ports.some((p) => p[key] !== null) ? d.ports.reduce((n, p) => n + (p[key] ?? 0), 0) : null)
  const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined
  const vlans = d.ports.some((p) => p.vlan !== undefined), poe = d.ports.some((p) => p.poe !== undefined)
  const vlanName = (id?: number) => d.vlans.find((v) => v.id === id)?.name || undefined
  const chosen = d.ports.find((p) => p.index === port) ?? null
  const model = [d.vendor, d.model].filter(Boolean).join(' ')
  // lit by the switch's own word: the socket the link is in, blinking with the traffic it counts; silent — nothing is lit
  const face = socketStates(d.ports.map((p, i) => ({ n: i + 1, port: { up: d.online ? p.up : null, medium: p.medium, activity: (p.rxBps ?? 0) + (p.txBps ?? 0) } })), socketsOf(tpl))

  return (
    <div className="space-y-4">
      <Link href="/infrastructure" className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-accent"><ArrowLeft size={13} />{t('back')}</Link>
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <StatusDot on={d.online} />
        <h1 className="text-lg font-medium text-text-primary">{d.name}</h1>
        {model && <span className="text-sm text-text-muted">{model}</span>}
        <span className="font-mono text-xs text-text-muted">{d.address}</span>
        <span className="ml-auto flex items-center gap-4 text-xs">
          <Link href={d.deviceId !== null ? `/inventory/${d.deviceId}` : '/inventory'} className="text-text-muted hover:text-accent">{t(d.deviceId !== null ? 'inInventory' : 'addToInventory')}</Link>
          {withConsole && <Link href={`/switches/${d.id}/console`} className="flex items-center gap-1.5 rounded-md border border-accent/40 px-2.5 py-1.5 text-accent hover:bg-accent/10"><SquareTerminal size={14} />{t('console')}</Link>}
        </span>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={t('ports')} value={`${up} / ${d.ports.length}`} />
        <Tile label={t('in')} value={bits(sum('rxBps'))} />
        <Tile label={t('out')} value={bits(sum('txBps'))} />
        <Tile label={t('uptime')} value={d.uptime ? fmtUptime(d.uptime) : '—'} sub={d.firmware} />
      </div>

      {tpl && hasFace(tpl, 'front') && (
        <section className="rounded-xl border border-border bg-surface p-4">
          <ScaleToFit width={1180} minScale={0.45}>
            <LiveFace tpl={tpl} side="front" name={d.name} state={{ ports: face }} />
          </ScaleToFit>
        </section>
      )}

      <Traffic id={d.id} port={chosen} />
      {chosen && <PortPanel key={chosen.index} d={d} port={chosen} onAsked={() => load()} />}

      <section className="overflow-x-auto rounded-xl border border-border bg-surface p-4">
        {d.change !== 'look' && <p className="mb-2 text-xs text-text-muted">{t('pickPort')}</p>}
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-text-muted">
              <th className="py-2 pr-4 font-normal">{t('port')}</th>
              <th className="py-2 pr-4 font-normal">{t('speed')}</th>
              {vlans && <th className="py-2 pr-4 font-normal">VLAN</th>}
              {poe && <th className="py-2 pr-4 font-normal">PoE</th>}
              <th className="py-2 pr-4 font-normal">{t('in')}</th>
              <th className="py-2 pr-4 font-normal">{t('out')}</th>
              <th className="py-2 font-normal">{t('behind')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/60">
            {d.ports.map((p) => (
              <tr key={p.index} className={`${p.index === port ? 'bg-accent/10' : ''} ${p.up ? '' : 'text-text-muted'}`}>
                <td className="py-1.5 pr-4">
                  <button type="button" aria-pressed={p.index === port} onClick={() => setPort((x) => (x === p.index ? null : p.index))} className="flex items-center gap-2 text-left hover:text-accent">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${p.up ? 'bg-accent' : p.off ? 'bg-red-500/70' : 'bg-text-muted/30'}`} title={t(p.up ? 'link' : p.off ? 'off' : 'noLink')} />
                    <span className="font-mono">{p.name}</span>
                    {p.alias && <span className="text-text-muted">{p.alias}</span>}
                  </button>
                </td>
                <td className="py-1.5 pr-4 font-mono">{speed(p.mbps)}</td>
                {vlans && <td className="py-1.5 pr-4 font-mono" title={vlanName(p.vlan)}>{p.vlan ?? '—'}{p.tagged && p.tagged.length > 0 && <span className="text-text-muted" title={p.tagged.join(', ')}> +{p.tagged.length}T</span>}</td>}
                {poe && <td className={`py-1.5 pr-4 ${p.poe === 'feeding' ? 'text-accent' : 'text-text-muted'}`}>{p.poe ? t(`poe.${p.poe}`) : '—'}</td>}
                <td className="py-1.5 pr-4 font-mono">{p.up ? bits(p.rxBps) : '—'}</td>
                <td className="py-1.5 pr-4 font-mono">{p.up ? bits(p.txBps) : '—'}</td>
                <td className="py-1.5"><Behind p={p} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  )
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-surface px-4 py-3">
      <div className="text-xs text-text-muted">{label}</div>
      <div className="mt-1 font-mono text-base text-text-primary">{value}</div>
      {sub && <div className="truncate text-[0.6875rem] text-text-muted" title={sub}>{sub}</div>}
    </div>
  )
}

/** who is known behind a port, and how many addresses the switch has learned there */
function Behind({ p }: { p: SwitchPortRow }) {
  const t = useTranslations('switchPage')
  if (p.learned === 0) return <span className="text-text-muted">—</span>
  const more = p.behind.length - NAMES_SHOWN
  return (
    <span title={p.behind.join(', ')}>
      {p.behind.slice(0, NAMES_SHOWN).join(', ')}{more > 0 && ` +${more}`}
      <span className={`text-text-muted ${p.behind.length ? 'ml-2' : ''}`}>{t('macs', { n: p.learned })}</span>
    </span>
  )
}

function Traffic({ id, port }: { id: string; port: SwitchPortRow | null }) {
  const t = useTranslations('switchPage')
  const { range, setRange } = useChartRange()
  const [data, setData] = useState<TrafficPoint[] | null>(null)
  const index = port?.index ?? null
  usePolling(async (alive) => {
    const r = await fetch(`/api/switches/${id}?range=${range}${index !== null ? `&port=${index}` : ''}`, { cache: 'no-store' }).catch(() => null)
    const got = r?.ok ? ((await r.json()) as { data: TrafficPoint[] }).data : []
    if (alive()) setData(got)
  }, RANGE_POLL_MS[range], [id, range, index])
  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Network size={16} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{port ? t('trafficOf', { port: port.name }) : t('traffic')}</h2>
        <span className="flex items-center gap-1 text-xs text-text-muted"><ArrowDown size={12} className="text-emerald-400" />{t('in')}<ArrowUp size={12} className="ml-2 text-sky-400" />{t('out')}</span>
        <span className="ml-auto"><ChartRangePicker range={range} setRange={setRange} /></span>
      </div>
      <div className="h-[200px]">
        {data === null || data.length === 0 ? <p className="py-16 text-center text-xs text-text-muted">{data === null ? '…' : t('noTraffic')}</p> : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: 8 }}>
              <CartesianGrid stroke="rgb(var(--border))" strokeOpacity={0.4} vertical={false} />
              <XAxis dataKey="ts" tickFormatter={fmtRangeTick(range)} tick={{ fontSize: 11, fill: 'rgb(var(--text-muted))' }} minTickGap={40} axisLine={false} tickLine={false} />
              <YAxis tickFormatter={(v: number) => bits(v)} width={72} tick={{ fontSize: 11, fill: 'rgb(var(--text-muted))' }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ background: 'rgb(var(--surface))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12 }}
                labelFormatter={(v) => new Date(Number(v) * 1000).toLocaleString()} formatter={(v: number, k: string) => [bits(v), t(k === 'rx' ? 'in' : 'out')]} />
              <Area type="monotone" dataKey="rx" stroke="rgb(52 211 153)" fill="rgb(52 211 153)" fillOpacity={0.12} strokeWidth={1.5} isAnimationActive={false} connectNulls />
              <Area type="monotone" dataKey="tx" stroke="rgb(56 189 248)" fill="rgb(56 189 248)" fillOpacity={0.12} strokeWidth={1.5} isAnimationActive={false} connectNulls />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  )
}
