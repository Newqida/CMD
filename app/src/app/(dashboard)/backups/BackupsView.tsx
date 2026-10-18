'use client'

import { useMemo, useState } from 'react'
import { Archive, Database, Play, Loader2, Check, AlertTriangle, Lock } from 'lucide-react'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'
import { useLocale, useTranslations } from 'next-intl'
import { formatAgo } from '@/lib/formatAgo'
import { useAggEntry } from '@/lib/useAggEntry'
import { useBackupRun } from '@/lib/useBackupRun'
import BackupCalendar from './BackupCalendar'

type KindFilter = 'all' | 'vzdump' | 'pg-dump'

interface Props {
  initialBackups: UnifiedBackup[]
}

export default function BackupsView({ initialBackups }: Props) {
  const tu = useTranslations('ui')
  const tb = useTranslations('backup')
  // live list from the normal.backups collector (store + SSE); the server-rendered list until it arrives
  const live = useAggEntry<UnifiedBackup[]>('normal.backups').data
  const backups = Array.isArray(live) ? live : initialBackups
  const storages = useMemo(() => Array.from(new Set(backups.flatMap(b => b.volid ? [b.volid.split(':')[0]] : []))), [backups])
  const [kind, setKind]       = useState<KindFilter>('all')
  const { state: runPg, output: runOutput, run: triggerPgDump } = useBackupRun(5000)
  // the last lines of the script output when the run failed
  const runError = runPg === 'err' ? runOutput.trim().split('\n').slice(-4).join('\n') : null

  const filtered = useMemo(() => backups.filter(b => kind === 'all' || b.kind === kind), [backups, kind])
  const grouped  = useMemo(() => {
    const byVmid = new Map<string, UnifiedBackup[]>()
    for (const b of filtered) {
      const key = b.kind === 'vzdump'
        ? `vzdump-${b.vmid ?? 'unknown'}`
        : 'pg-dump'
      if (!byVmid.has(key)) byVmid.set(key, [])
      byVmid.get(key)!.push(b)
    }
    return Array.from(byVmid.entries())
  }, [filtered])


  return (
    <div className="space-y-6">
      <BackupCalendar backups={backups} />
      {/* Controls */}
      <div className="flex items-center gap-2 flex-wrap">
<div className="flex rounded border border-border overflow-hidden">
        <Chip active={kind === 'all'}      onClick={() => setKind('all')}>all ({backups.length})</Chip>
        <Chip active={kind === 'vzdump'}   onClick={() => setKind('vzdump')}>
          <Archive size={11} className="inline mr-1" />
          vzdump ({backups.filter(b => b.kind === 'vzdump').length})
        </Chip>
        <Chip active={kind === 'pg-dump'}  onClick={() => setKind('pg-dump')}>
          <Database size={11} className="inline mr-1" />
          pg_dump ({backups.filter(b => b.kind === 'pg-dump').length})
        </Chip>
        </div>

        <div className="flex-1" />

        <button
          type="button"
          onClick={triggerPgDump}
          disabled={runPg === 'running'}
          className={`px-3 py-1.5 text-body rounded border transition-colors flex items-center gap-1.5 ${
            runPg === 'ok'  ? 'bg-accent/20 text-accent border-accent/40'
            : runPg === 'err' ? 'bg-red-500/20 text-red-300 border-red-500/40'
            : 'border-accent/30 bg-accent/10 text-accent hover:bg-accent/20'
          } disabled:opacity-70`}
        >
          {runPg === 'running' ? <Loader2 size={12} className="animate-spin" />
          : runPg === 'ok'    ? <Check size={12} />
          : runPg === 'err'   ? <AlertTriangle size={12} />
          : <Play size={12} />}
          {runPg === 'running' ? tb('running')
          : runPg === 'ok'    ? tb('done')
          : runPg === 'err'   ? tb('failed')
          : tb('runNow')}
        </button>
      </div>

      {runError && (
        <div className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded p-2">
          {runError}
        </div>
      )}

      {/* Retention info */}
      <div className="text-xs text-text-muted bg-surface border border-border rounded-lg px-3 py-2">
        {tu('msg.retention', { storages: storages.join(', ') || '—' })}
      </div>

      {/* Backups list */}
      {grouped.length === 0 ? (
        <div className="p-6 text-center text-xs text-text-muted bg-surface border border-border rounded-lg">
          {tu('msg.noBackups')}
        </div>
      ) : (
        <div className="space-y-4">
          {grouped.map(([groupKey, items]) => (
            <BackupGroup key={groupKey} groupKey={groupKey} items={items} />
          ))}
        </div>
      )}
    </div>
  )
}

// -------------------------------------------------------------------

function Chip({ children, active, onClick }: { children: React.ReactNode; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-1.5 py-0.5 text-[0.6875rem] leading-4 font-mono transition-colors ${
        active ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'
      }`}
    >
      {children}
    </button>
  )
}

function BackupGroup({ groupKey, items }: { groupKey: string; items: UnifiedBackup[] }) {
  const tu = useTranslations('ui')
  const locale = useLocale()
  const first = items[0]
  const isVzdump = first.kind === 'vzdump'
  const label = isVzdump
    ? `vzdump · vmid ${first.vmid ?? '?'}`
    : 'pg_dump · cc-postgres'

  return (
    <section className="bg-surface rounded-lg border border-border overflow-hidden">
      <header className="px-4 py-2 border-b border-border flex items-center gap-2">
        {isVzdump
          ? <Archive size={13} className="text-accent" />
          : <Database size={13} className="text-accent" />}
        <h3 className="text-text-primary text-sm font-medium uppercase tracking-wide">{label}</h3>
        <span className="text-xs text-text-muted">
          {tu('msg.groupMeta', { n: items.length, ago: formatAgo(Date.now() / 1000 - items[0].ctime, locale) })}
        </span>
      </header>
      <ul className="divide-y divide-border">
        {items.map(b => (
          <li key={b.name} className="px-4 py-2.5 flex items-center gap-3 text-body">
            <span className="tabular-nums text-text-muted min-w-[10ch] text-xs">
              {formatBytes(b.size)}
            </span>
            <span className="text-text-primary truncate min-w-0 flex-1 font-mono">
              {b.name}
            </span>
            {b.protected && (
              <span className="text-body text-amber-400 flex items-center gap-1">
                <Lock size={10} /> {tu('msg.protected')}
              </span>
            )}
            <span className="text-text-muted tabular-nums shrink-0 text-xs">
              {new Date(b.ctime * 1000).toLocaleString(locale)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'kB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}
