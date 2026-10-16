'use client'

import { useEffect, useMemo, useState } from 'react'
import { Archive, Database, Play, Loader2, Check, AlertTriangle, Lock } from 'lucide-react'
import type { UnifiedBackup } from './page'
import BackupCalendar from './BackupCalendar'

type KindFilter = 'all' | 'vzdump' | 'pg-dump'

interface Props {
  initialBackups: UnifiedBackup[]
  vzdumpStorage:  string
}

export default function BackupsView({ initialBackups, vzdumpStorage }: Props) {
  const [backups, setBackups] = useState(initialBackups)
  const [kind, setKind]       = useState<KindFilter>('all')
  const [runPg, setRunPg]     = useState<'idle' | 'running' | 'ok' | 'err'>('idle')
  const [runError, setRunError] = useState<string | null>(null)

  // Poll every 30s so new backups appear without a reload.
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const r = await fetch('/api/backups', { cache: 'no-store' })
        if (!r.ok || cancelled) return
        const j = await r.json()
        setBackups(j.backups ?? [])
      } catch { /* silent */ }
    }
    const id = setInterval(tick, 30_000)
    return () => { cancelled = true; clearInterval(id) }
  }, [])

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

  const triggerPgDump = async () => {
    if (runPg === 'running') return
    setRunPg('running'); setRunError(null)
    try {
      const r = await fetch('/api/backup/run', { method: 'POST' })
      if (r.ok) {
        setRunPg('ok')
        // Re-fetch so the new file appears.
        const bs = await fetch('/api/backups', { cache: 'no-store' }).then(x => x.json())
        setBackups(bs.backups ?? [])
      } else {
        setRunPg('err')
        setRunError(await r.text())
      }
      setTimeout(() => { setRunPg('idle'); setRunError(null) }, 5000)
    } catch (e) {
      setRunPg('err')
      setRunError(String(e))
      setTimeout(() => { setRunPg('idle'); setRunError(null) }, 5000)
    }
  }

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
          {runPg === 'running' ? 'Backing up…'
          : runPg === 'ok'    ? 'pg_dump done'
          : runPg === 'err'   ? 'Failed'
          : 'pg_dump now'}
        </button>
      </div>

      {runError && (
        <div className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded p-2">
          {runError}
        </div>
      )}

      {/* Retention info */}
      <div className="text-xs text-text-muted bg-surface border border-border rounded-lg px-3 py-2">
        <span className="text-text-primary font-medium">Retention:</span>{' '}
        vzdump keep-last-2 (schedule 21:00 daily, storage <code className="text-accent">{vzdumpStorage}</code>) ·
        pg_dump keep-last-2 (systemd timer 22:00, mount <code className="text-accent">/backups</code>)
      </div>

      {/* Backups list */}
      {grouped.length === 0 ? (
        <div className="p-6 text-center text-xs text-text-muted bg-surface border border-border rounded-lg">
          No backups yet — press <em>pg_dump now</em> or wait for the 21:00 vzdump run.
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
          · {items.length} backups · newest {relativeTime(items[0].ctime)}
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
                <Lock size={10} /> protected
              </span>
            )}
            <span className="text-text-muted tabular-nums shrink-0 text-xs">
              {new Date(b.ctime * 1000).toLocaleString()}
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

function relativeTime(unixSec: number): string {
  const diff = Date.now() / 1000 - unixSec
  if (diff < 60)    return `${Math.floor(diff)}s ago`
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`
  return `${Math.floor(diff / 86400)}d ago`
}
