'use client'

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { countryName } from '@/lib/countryName'
import { HeartPulse, ListChecks, TrendingUp, Globe, AlertTriangle } from 'lucide-react'
import { usePolling } from '@/lib/usePolling'

// Domain left sidebar — 3 stacked glass-cards (Health / Total / Traffic Heatmap)
// + Top countries (a separate card below, if there is data).
// Vertical stacking.

interface DayStat {
  date: string
  requests: number
  bytes: number
  threats: number
  pageViews: number
  uniques: number
}
interface Totals {
  requests: number
  cachedRequests: number
  bytes: number
  threats: number
  cacheHitRatio: number
}
interface AnalyticsResp {
  configured: boolean
  days?:      DayStat[]
  totals?:    Totals
  since?:     string
  until?:     string
  error?:     string
}
interface CountriesResp {
  configured: boolean
  countries?: { country: string; requests: number }[]
}

interface Props {
  totalRecords: number
}

function fmtNumber(n: number): string {
  if (n < 1000) return `${n}`
  if (n < 1000000) return `${(n / 1000).toFixed(1)}k`
  return `${(n / 1000000).toFixed(1)}M`
}
function fmtBytes(n: number): string {
  const units = ['B', 'kB', 'MB', 'GB', 'TB']
  let v = n, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(1) : v.toFixed(0)} ${units[i]}`
}

function countryFlag(code: string): string {
  if (code.length !== 2) return '🏳️'
  const up = code.toUpperCase()
  return String.fromCodePoint(
    0x1F1E6 + up.charCodeAt(0) - 65,
    0x1F1E6 + up.charCodeAt(1) - 65,
  )
}

export default function DomainSidebar({ totalRecords }: Props) {
  const tu = useTranslations('ui')
  const locale = useLocale()
  const t = useTranslations('network.sidebar')
  const [a, setA] = useState<AnalyticsResp | null>(null)
  const [c, setC] = useState<CountriesResp | null>(null)
  const [err, setErr] = useState<string | null>(null)

  usePolling(async (alive) => {
    try {
      const [ar, cr] = await Promise.all([
        fetch('/api/cloudflare/analytics?days=7').then(r => r.ok ? r.json() : null),
        fetch('/api/cloudflare/countries').then(r => r.ok ? r.json() : null),
      ])
      if (!alive()) return
      setA(ar); setC(cr)
      if (ar?.configured === false) setErr(tu('dns.cfNotConfigured'))
      else if (ar?.error) setErr(String(ar.error))
      else setErr(null)
    } catch (e: unknown) {
      if (alive()) setErr(e instanceof Error ? e.message : String(e))
    }
  }, 30_000, [])

  if (err) {
    return (
      <div className="glass-card rounded-xl p-4 flex gap-2 text-body text-amber-200/80">
        <AlertTriangle size={14} className="mt-0.5 shrink-0" /> {err}
      </div>
    )
  }

  const totals = a?.totals
  const days = a?.days ?? []
  const maxReq = Math.max(...days.map(d => d.requests), 1)
  const topCountries = (c?.countries ?? []).slice(0, 8)
  const maxCountryReq = topCountries[0]?.requests ?? 1

  return (
    <div className="space-y-4">
      {/* Health Status */}
      <div className="glass-card rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <HeartPulse size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">{t('healthStatus')}</span>
        </div>
        <div className="text-3xl lg-heading text-page-accent font-medium tabular-nums">
          {totals ? `${(totals.cacheHitRatio * 100).toFixed(2)}%` : '—'}
        </div>
        {/* Mini bars 7d */}
        <div className="flex items-end gap-0.5 h-4 mt-3">
          {days.map(d => (
            <div
              key={d.date}
              className="flex-1 rounded-sm"
              style={{
                height: `${(d.requests / maxReq) * 100}%`,
                minHeight: '2px',
                background: 'rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b) / 0.6)',
              }}
              title={`${d.date}: ${tu('msg.req', { n: fmtNumber(d.requests) })}`}
            />
          ))}
        </div>
        <div className="text-xs text-text-muted mt-2 flex justify-between">
          <span>{tu('msg.cacheHit7d')}</span>
          <span className="tabular-nums text-page-accent">{fmtNumber(totals?.cachedRequests ?? 0)}</span>
        </div>
      </div>

      {/* Total Records */}
      <div className="glass-card rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <ListChecks size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">{t('totalRecords')}</span>
        </div>
        <div className="text-3xl lg-heading text-text-primary font-medium tabular-nums">
          {totalRecords.toLocaleString('en-US')}
        </div>
        <div className="text-xs text-text-muted mt-2 flex items-center gap-1">
          <TrendingUp size={11} className="text-page-accent" />
          <span>{t('dnsRecordsInZone')}</span>
        </div>
      </div>

      {/* Traffic Heatmap */}
      <div className="glass-card rounded-xl p-5">
        <div className="flex items-center gap-2 mb-3">
          <TrendingUp size={14} className="text-page-accent" />
          <span className="lg-mono text-sm font-medium uppercase tracking-wide">{t('traffic7d')}</span>
        </div>
        <div className="flex items-end gap-1 h-20">
          {days.map(d => (
            <div key={d.date} className="flex-1 flex flex-col items-center gap-1">
              <div
                className="w-full rounded-t"
                style={{
                  height: `${(d.requests / maxReq) * 100}%`,
                  minHeight: '3px',
                  background: 'linear-gradient(to top, rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b) / 0.15), rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b) / 0.7))',
                }}
                title={`${d.date}: ${tu('msg.req', { n: fmtNumber(d.requests) })} · ${fmtBytes(d.bytes)}`}
              />
              <span className="text-xs text-text-muted lg-mono">{d.date.slice(-2)}</span>
            </div>
          ))}
        </div>
        <div className="text-xs text-text-muted mt-2 flex justify-between">
          <span>{tu('msg.req', { n: fmtNumber(totals?.requests ?? 0) })}</span>
          <span className="text-page-accent">{fmtBytes(totals?.bytes ?? 0)}</span>
        </div>
      </div>

      {/* Top countries (compact) */}
      {topCountries.length > 0 && (
        <div className="glass-card rounded-xl p-5">
          <div className="flex items-center gap-2 mb-3">
            <Globe size={14} className="text-page-accent" />
            <span className="lg-mono text-sm font-medium uppercase tracking-wide">{t('topCountries23h')}</span>
          </div>
          <div className="space-y-1.5">
            {topCountries.map(cc => (
              <div key={cc.country} className="flex items-center gap-2 text-body">
                <span className="text-base leading-none w-5 text-center" aria-hidden>{countryFlag(cc.country)}</span>
                <span className="text-text-primary/80 flex-1 truncate lg-mono text-body">
                  {countryName(cc.country, locale)}
                </span>
                <div className="w-16 h-1 bg-hover/5 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${(cc.requests / maxCountryReq) * 100}%`,
                      background: 'rgb(var(--page-accent-r) var(--page-accent-g) var(--page-accent-b) / 0.6)',
                    }}
                  />
                </div>
                <span className="lg-mono text-body text-text-muted tabular-nums w-10 text-right">
                  {fmtNumber(cc.requests)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
