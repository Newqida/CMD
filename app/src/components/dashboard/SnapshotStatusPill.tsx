'use client'

import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'
import { Camera, AlertTriangle, ExternalLink } from 'lucide-react'

// SnapshotStatusPill — shows the age of the latest host snapshot
// (host script → /api/sync/snapshot). Freshness threshold — 2h
// (hourly timer, +1h margin for delays). Clicks through to /inventory.

interface HostSummary {
  hostname:   string
  capturedAt: string
  ageSec:     number
  bytes:      number
}

interface Resp { hosts: HostSummary[] }

const FRESH_SEC = 2 * 3600

function formatAge(sec: number): string {
  if (sec < 60)    return `${Math.max(0, Math.floor(sec))}s`
  if (sec < 3600)  return `${Math.floor(sec / 60)}m`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h`
  return `${Math.floor(sec / 86400)}d`
}

function formatSize(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} kB`
  return `${(b / 1024 / 1024).toFixed(2)} MB`
}

export default function SnapshotStatusPill() {
  const tu = useTranslations('ui')
  const { snap: slowSnap, err: aggErr } = useAgg('slow')
  const entry = pick<Resp>(slowSnap ?? { ts: '', level: 'slow', entries: {} }, 'slow.snapshot')
  const data = entry?.data ?? null
  const loading = !slowSnap && !aggErr
  const err = Boolean(aggErr)

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap min-h-11">
        <span className="text-text-muted text-xs">{tu('loading')}</span>
      </div>
    )
  }

  if (err || !data) {
    return (
      <Link
        href="/inventory"
        className="bg-surface border border-yellow-400/40 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap gap-2 text-body text-yellow-400 hover:bg-hover/5 transition-colors"
      >
        <AlertTriangle size={13} />
        {tu('dash.snapDown')}
      </Link>
    )
  }

  const hosts = data.hosts
  if (hosts.length === 0) {
    return (
      <Link
        href="/inventory"
        className="bg-surface border border-yellow-400/40 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap gap-2 text-body text-yellow-400 hover:bg-hover/5 transition-colors"
      >
        <Camera size={13} />
        <span>{tu('dash.noSnapshot')}</span>
        <span className="text-text-muted/70 text-xs">{tu('dash.noSnapshotHint')}</span>
      </Link>
    )
  }

  // The worst (oldest) snapshot decides the pill colour.
  const oldest = hosts.reduce((a, b) => a.ageSec > b.ageSec ? a : b)
  const stale = oldest.ageSec > FRESH_SEC
  const tone = stale ? 'border-yellow-400/40' : 'border-border'
  const iconColor = stale ? 'text-yellow-400' : 'ic-storage'

  return (
    <Link
      href="/inventory"
      className={`bg-surface border ${tone} rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap gap-3 text-body hover:bg-hover/5 transition-colors group`}
    >
      <Camera size={13} className={iconColor} />
      <span className="text-text-muted text-xs">{tu('dash.snapshot')}</span>
      <span className="font-mono text-text-primary">{oldest.hostname}</span>
      <span className={`font-mono ${stale ? 'text-yellow-400' : 'text-text-primary'}`}>
        {tu('dash.ago', { v: formatAge(oldest.ageSec) })}
      </span>
      <span className="text-text-muted/60 text-xs">
        · {formatSize(oldest.bytes)}
      </span>
      {hosts.length > 1 && (
        <span className="text-text-muted/60 text-xs">
          · {tu('dash.hosts', { n: hosts.length })}
        </span>
      )}
      <span className="ml-auto text-text-muted/60 group-hover:text-text-primary transition-colors flex items-center gap-1 text-xs">
        <ExternalLink size={11} />
      </span>
    </Link>
  )
}
