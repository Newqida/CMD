'use client'

import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'
import { Database, HardDrive, ExternalLink, AlertTriangle } from 'lucide-react'

// BackupStatusPill — a compact summary of "when were the last pg_dump and vzdump".
// Shown at the top of the Backups page.
//
// Freshness threshold — 30 hours (daily jobs, +6h margin).
// Older — yellow border + warning icon.

interface UnifiedBackup {
  kind:  'vzdump' | 'pg-dump'
  name:  string
  ctime: number   // unix seconds
  size:  number
}

const FRESH_HOURS = 30

function formatAge(sec: number): string {
  const now = Date.now() / 1000
  const diff = now - sec
  if (diff < 60)     return `${Math.max(0, Math.floor(diff))}s`
  if (diff < 3600)   return `${Math.floor(diff / 60)}m`
  if (diff < 86400)  return `${Math.floor(diff / 3600)}h`
  return `${Math.floor(diff / 86400)}d`
}

function latestOf(backups: UnifiedBackup[], kind: 'vzdump' | 'pg-dump'): UnifiedBackup | null {
  const filtered = backups.filter(b => b.kind === kind)
  if (!filtered.length) return null
  return filtered.reduce((a, b) => a.ctime > b.ctime ? a : b)
}

function isFresh(b: UnifiedBackup | null): boolean {
  if (!b) return false
  return (Date.now() / 1000 - b.ctime) < FRESH_HOURS * 3600
}

export default function BackupStatusPill() {
  const tu = useTranslations('ui')
  const { snap: normalSnap, err: aggErr } = useAgg('normal')
  const entry = pick<UnifiedBackup[]>(normalSnap ?? { ts: '', level: 'normal', entries: {} }, 'normal.backups')
  const backups = entry?.data ?? null
  const loading = !normalSnap && !aggErr
  const err = Boolean(aggErr)

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap min-h-11">
        <span className="text-text-muted text-xs">{tu('loading')}</span>
      </div>
    )
  }

  if (err) {
    return (
      <Link
        href="/backups"
        className="bg-surface border border-yellow-400/40 rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap gap-2 text-body text-yellow-400 hover:bg-hover/5 transition-colors"
      >
        <AlertTriangle size={13} />
        {tu('dash.backupDown')}
      </Link>
    )
  }

  const pg = latestOf(backups ?? [], 'pg-dump')
  const vz = latestOf(backups ?? [], 'vzdump')

  // The worse of the two decides the border — if either is stale, it turns yellow.
  const staleAny = (pg && !isFresh(pg)) || (vz && !isFresh(vz)) || !pg || !vz
  const tone = staleAny ? 'border-yellow-400/40' : 'border-border'

  const pgColor = isFresh(pg) ? 'text-accent' : 'text-yellow-400'
  const vzColor = isFresh(vz) ? 'text-accent' : 'text-yellow-400'

  return (
    <Link
      href="/backups"
      className={`bg-surface border ${tone} rounded-xl px-4 py-2.5 flex flex-wrap items-center gap-y-1 [&_span]:whitespace-nowrap gap-4 text-body hover:bg-hover/5 transition-colors group`}
    >
      <span className={`flex items-center gap-1.5 ${pgColor}`}>
        <Database size={13} className={isFresh(pg) ? 'ic-storage' : ''} />
        <span className="text-text-muted text-xs">pg_dump</span>
        <span className="font-mono">
          {pg ? tu('dash.ago', { v: formatAge(pg.ctime) }) : '—'}
        </span>
      </span>

      <span className={`flex items-center gap-1.5 ${vzColor}`}>
        <HardDrive size={13} className={isFresh(vz) ? 'ic-storage' : ''} />
        <span className="text-text-muted text-xs">vzdump</span>
        <span className="font-mono">
          {vz ? tu('dash.ago', { v: formatAge(vz.ctime) }) : '—'}
        </span>
      </span>

      <span className="text-text-muted/60 text-xs">
        · {tu('dash.total', { n: backups?.length ?? 0 })}
      </span>

      <span className="ml-auto text-text-muted/60 group-hover:text-text-primary transition-colors flex items-center gap-1 text-xs">
        <span>{tu('dash.details')}</span>
        <ExternalLink size={11} />
      </span>
    </Link>
  )
}
