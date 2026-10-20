'use client'

// A shared badge for "what state the collector data is in".
// Every card calls useAggEntry(key), passes the status here,
// and we decide what to show: loading / stale / error / missing / configured=false.
// Live data → returns null (the card draws its normal UI).

import { useTranslations } from 'next-intl'
import type { AggEntryStatus } from '@/lib/useAggEntry'
import { AlertTriangle, CircleDashed, Clock, Ban } from 'lucide-react'
import { useNow } from '@/lib/useNow'

function fmtAge(sec: number | null): string {
  if (sec == null) return '—'
  if (sec < 60) return `${sec}s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m`
  return `${Math.floor(sec / 3600)}h`
}

interface Props {
  status: AggEntryStatus<unknown>
  /** If set, error/stale are not rendered while `data` exists — tooltip only. */
  compact?: boolean
  /** Staleness threshold in seconds (default — automatic by level). */
  staleAfterSec?: number
}

/**
 * Returns null when the data is fresh and error-free — otherwise
 * renders a coloured chip (top-right corner of the card).
 */
export default function DataStatus({ status: raw, compact, staleAfterSec }: Props) {
  const tu = useTranslations('ui')
  // the only place that ticks every second: the age of the data shown on the chip
  const now = useNow()
  const ageSec = raw.ts && now ? Math.max(0, Math.floor((now - Date.parse(raw.ts)) / 1000)) : raw.ageSec
  const status = { ...raw, ageSec }
  if (status.loading) {
    return (
      <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1"
            style={{ background: 'rgb(var(--hover) / 0.05)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.waiting')}>
        <CircleDashed size={12} className="animate-spin" />
        {tu('ds.loading')}
      </span>
    )
  }

  if (!status.configured) {
    return (
      <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1"
            style={{ background: 'rgb(var(--text-muted) / 0.15)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.notConfiguredTip')}>
        <Ban size={12} />
        {tu('ds.notConfigured')}
      </span>
    )
  }

  if (!status.exists) {
    return (
      <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1"
            style={{ background: 'rgb(var(--text-muted) / 0.15)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.noDataTip')}>
        <CircleDashed size={12} />
        {tu('ds.noData')}
      </span>
    )
  }

  if (status.error) {
    return (
      <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1"
            style={{ background: 'rgb(var(--c-bad) / 0.15)', color: 'rgb(var(--c-bad))' }}
            title={tu('ds.errorTip', { e: status.error })}>
        <AlertTriangle size={12} />
        {tu('ds.error')}
      </span>
    )
  }

  const isStale = status.stale || (staleAfterSec != null && (status.ageSec ?? 0) > staleAfterSec)
  if (isStale) {
    return (
      <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1"
            style={{ background: 'rgb(var(--c-warn) / 0.15)', color: 'rgb(var(--c-warn))' }}
            title={status.stale ? `${tu('ds.failedTick')}${status.staleReason ? ` — ${status.staleReason}` : ''}` : tu('ds.staleTip', { age: fmtAge(status.ageSec) })}>
        <Clock size={12} />
        {tu('ds.stale')} · {fmtAge(status.ageSec)}
      </span>
    )
  }

  if (compact) return null
  // fresh: render a thin age chip only if > 5s (otherwise noise)
  if ((status.ageSec ?? 0) <= 5) return null
  return (
    <span className="lg-mono text-body px-1.5 py-0.5 rounded-sm flex items-center gap-1 opacity-60"
          style={{ color: 'rgb(var(--text-muted))' }}
          title={tu('ds.updated', { age: fmtAge(status.ageSec) })}>
      <Clock size={12} />
      {fmtAge(status.ageSec)}
    </span>
  )
}
