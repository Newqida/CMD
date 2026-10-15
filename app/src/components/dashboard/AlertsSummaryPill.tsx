'use client'

import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'
import { AlertTriangle, Flame, Clock, ShieldCheck, BellOff, ExternalLink, ChevronDown } from 'lucide-react'

// AlertsSummaryPill — a compact summary of Alertmanager + Prometheus rules,
// on the Dashboard overview row.
//
// The header shows 3 numbers: firing / pending / silenced. The chevron
// expands the top-3 firing rules inline (a quick glance without leaving for /alerts).
// The "details" button always leads to /alerts.

interface AmAlert {
  fingerprint: string
  startsAt: string
  status: { state: 'active' | 'suppressed' | 'unprocessed'; silencedBy: string[] }
  labels: Record<string, string>
  annotations: Record<string, string>
}

interface PromRule {
  name: string
  state?: 'inactive' | 'pending' | 'firing'
  type: 'alerting' | 'recording'
  annotations?: Record<string, string>
  labels?: Record<string, string>
}

interface RuleGroup { rules: PromRule[] }

interface AlertsResp {
  alerts: AmAlert[]
  groups: RuleGroup[]
}

// Expanded detail rows — top-3 firing by severity/alphabet.
function pickTopFiring(alerts: AmAlert[], rules: PromRule[]): Array<{
  name:     string
  severity: string
  summary:  string
  since:    string | null
}> {
  // Prefer Alertmanager active alerts — they have passed their `for` window and triggered a receiver.
  // Fall back to Prometheus rules if Alertmanager is empty.
  const active = alerts.filter(a => a.status.state === 'active')
  if (active.length > 0) {
    return active
      .slice()
      .sort((a, b) => {
        const sevRank = (s: string) => s === 'critical' ? 0 : s === 'warning' ? 1 : 2
        const sa = sevRank(a.labels.severity ?? '')
        const sb = sevRank(b.labels.severity ?? '')
        if (sa !== sb) return sa - sb
        return (a.labels.alertname ?? '').localeCompare(b.labels.alertname ?? '')
      })
      .slice(0, 3)
      .map(a => ({
        name:     a.labels.alertname ?? '(unnamed)',
        severity: a.labels.severity ?? 'info',
        summary:  a.annotations.summary ?? a.annotations.description ?? '',
        since:    a.startsAt || null,
      }))
  }
  return rules
    .filter(r => r.state === 'firing')
    .slice(0, 3)
    .map(r => ({
      name:     r.name,
      severity: r.labels?.severity ?? 'info',
      summary:  r.annotations?.summary ?? r.annotations?.description ?? '',
      since:    null,
    }))
}

function formatSince(iso: string | null): string {
  if (!iso) return ''
  const then = new Date(iso).getTime()
  if (isNaN(then)) return ''
  const diff = (Date.now() - then) / 1000
  if (diff < 60)    return `${Math.floor(diff)}s`
  if (diff < 3600)  return `${Math.floor(diff / 60)}m`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`
  return `${Math.floor(diff / 86400)}d`
}

function sevColor(s: string): string {
  return s === 'critical' ? 'text-red-400'
       : s === 'warning'  ? 'text-yellow-400'
       : 'text-text-muted'
}

export default function AlertsSummaryPill() {
  const tu = useTranslations('ui')
  const [expanded, setExpanded] = useState(false)
  const { snap: normalSnap, err: aggErr } = useAgg('normal')
  const entry = pick<AlertsResp>(normalSnap ?? { ts: '', level: 'normal', entries: {} }, 'normal.alertsFull')
  const data = entry?.data ?? null
  const loading = !normalSnap && !aggErr
  const err = Boolean(aggErr)

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl px-4 py-2.5 flex items-center gap-3 h-11">
        <span className="text-text-muted text-xs">{tu('loading')}</span>
      </div>
    )
  }

  if (err) {
    return (
      <Link
        href="/alerts"
        className="bg-surface border border-yellow-400/40 rounded-xl px-4 py-2.5 flex items-center gap-2 text-xs text-yellow-400 hover:bg-hover/5 transition-colors"
      >
        <AlertTriangle size={13} />
        {tu('dash.amDown')}
      </Link>
    )
  }

  const alerts = data?.alerts ?? []
  const rules  = (data?.groups ?? []).flatMap(g => g.rules).filter(r => r.type === 'alerting')

  const amActive     = alerts.filter(a => a.status.state === 'active').length
  const amSuppressed = alerts.filter(a => a.status.state === 'suppressed').length
  const promFiring   = rules.filter(r => r.state === 'firing').length
  const promPending  = rules.filter(r => r.state === 'pending').length

  const firing    = Math.max(amActive, promFiring)
  const pending   = promPending
  const silenced  = amSuppressed
  const total     = firing + pending
  const allClear  = total === 0 && silenced === 0

  const tone = firing > 0 ? 'border-red-400/40'
             : pending > 0 ? 'border-yellow-400/40'
             : 'border-border'

  const details = firing > 0 ? pickTopFiring(alerts, rules) : []
  const canExpand = firing > 0 && details.length > 0

  return (
    <div className={`bg-surface border ${tone} rounded-xl overflow-hidden`}>
      {/* Header row — the same data as before, now without a full-row Link,
          so the expand button does not conflict with navigation. */}
      <div className="px-4 py-2.5 flex items-center gap-3 text-xs">
        {allClear ? (
          <>
            <ShieldCheck size={13} className="ic-security" />
            <span className="text-accent font-medium">{tu('dash.allClear')}</span>
            <span className="text-text-muted/60">
              {tu('dash.rulesArmed', { n: rules.length })}
            </span>
          </>
        ) : (
          <>
            {firing > 0 && (
              <span className="flex items-center gap-1.5 text-red-400 font-medium">
                <Flame size={13} className="animate-pulse" />
                {tu('dash.firing', { n: firing })}
              </span>
            )}
            {pending > 0 && (
              <span className="flex items-center gap-1.5 text-yellow-400">
                <Clock size={13} />
                {tu('dash.pending', { n: pending })}
              </span>
            )}
            {silenced > 0 && (
              <span className="flex items-center gap-1.5 text-text-muted">
                <BellOff size={11} />
                {tu('dash.silenced', { n: silenced })}
              </span>
            )}
            <span className="text-text-muted/60 ml-1">
              · {tu('dash.ofRules', { n: rules.length })}
            </span>
          </>
        )}

        <div className="ml-auto flex items-center gap-2">
          {canExpand && (
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              className="text-text-muted/70 hover:text-text-primary transition-colors flex items-center gap-1"
              aria-expanded={expanded}
              aria-label={expanded ? 'Collapse' : 'Expand top 3 firing'}
            >
              <span>{expanded ? tu('dash.hide') : tu('dash.top', { n: Math.min(3, details.length) })}</span>
              <ChevronDown
                size={12}
                className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
              />
            </button>
          )}
          <Link
            href="/alerts"
            className="text-text-muted/70 hover:text-text-primary transition-colors flex items-center gap-1"
          >
            <span>{tu('dash.details')}</span>
            <ExternalLink size={11} />
          </Link>
        </div>
      </div>

      {/* Inline expanded rows — top-3 firing rules, each on its own line. */}
      {expanded && canExpand && (
        <div className="border-t border-border divide-y divide-border/60">
          {details.map((d, i) => (
            <Link
              key={`${d.name}-${i}`}
              href="/alerts"
              className="px-4 py-2 flex items-baseline gap-3 text-xs hover:bg-hover/5 transition-colors"
            >
              <span className={`font-medium ${sevColor(d.severity)}`}>
                {d.severity === 'critical' ? '●' : d.severity === 'warning' ? '◐' : '○'}
              </span>
              <span className="font-mono text-text-primary">{d.name}</span>
              {d.summary && (
                <span className="text-text-muted truncate flex-1">— {d.summary}</span>
              )}
              {d.since && (
                <span className="text-text-muted/60 font-mono shrink-0">
                  {formatSince(d.since)}
                </span>
              )}
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
