'use client'

// Availability · blackbox — Prometheus probes (ICMP / TCP / HTTPS / health). The normal.probes collector.
// Probes run from inside the network (through the internal DNS), Cloudflare is not involved.

import InfoHint from '@/components/InfoHint'
import { Radar } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import type { ProbesSnapshot } from '@/lib/collect/collectors/monitoring'

// blackbox-external-https → https, blackbox-agg-health → health
function kind(job: string): string {
  return job.replace(/^blackbox-/, '').replace(/^(external|internal)-https$/, 'https ($1)').replace(/^agg-health$/, 'health')
}

function ms(sec: number | null): string {
  if (sec === null) return '—'
  return sec < 1 ? `${Math.round(sec * 1000)} ms` : `${sec.toFixed(1)} s`
}

export default function AvailabilityCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.availability')
  const status = useAggEntry<ProbesSnapshot>('normal.probes')
  const data = status.data && 'probes' in status.data ? status.data : null
  const allOk = data ? data.summary.ok === data.summary.total : true

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Radar size={16} className="ic-network" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <InfoHint text={tuH('hint.avail')} />
        <span className="ml-auto flex items-center gap-3">
          <DataStatus status={status} compact />
        </span>
      </div>

      {!data ? (
        <div className="text-xs text-text-muted py-6 text-center">{t('loading')}</div>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-text-muted text-[0.6875rem] uppercase tracking-wide border-b border-border/60">
              <th className="text-left font-medium py-1.5 pr-2">{t('target')}</th>
              <th className="text-center font-medium py-1.5 px-2">{t('time')}</th>
              <th className="text-center font-medium py-1.5 px-2">{t('ssl')}</th>
              <th className="text-center font-medium py-1.5 px-2">{t('day')}</th>
            </tr>
          </thead>
          <tbody>
            {data.probes.map(p => (
              <tr key={`${p.job}|${p.target}`} className="border-b border-border/30">
                <td className="py-1.5 pr-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${p.ok ? 'bg-accent' : 'bg-red-400'}`} />
                    <span className="font-mono text-text-primary truncate" title={p.target}>
                      {p.target.replace(/^https?:\/\//, '')}
                    </span>
                    <span className="text-[0.6875rem] text-text-muted/70 whitespace-nowrap">
                      {kind(p.job)}{p.httpStatus ? ` · ${p.httpStatus}` : ''}
                    </span>
                  </div>
                </td>
                <td className="py-1.5 px-2 text-right font-mono text-text-muted">{ms(p.durationSec)}</td>
                <td className={`py-1.5 px-2 text-right font-mono ${
                  p.sslDaysLeft === null ? 'text-text-muted/50' : p.sslDaysLeft < 7 ? 'text-red-400' : p.sslDaysLeft < 21 ? 'text-yellow-400' : 'text-text-muted'
                }`}>
                  {p.sslDaysLeft === null ? '—' : t('sslDays', { d: p.sslDaysLeft })}
                </td>
                <td className={`py-1.5 pl-2 text-right font-mono ${
                  p.avail24h === null ? 'text-text-muted/50' : p.avail24h < 0.99 ? 'text-red-400' : p.avail24h < 0.999 ? 'text-yellow-400' : 'text-accent'
                }`}>
                  {p.avail24h === null ? '—' : `${(p.avail24h * 100).toFixed(p.avail24h === 1 ? 0 : 2)}%`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}
