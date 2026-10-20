'use client'

// Backups: a summary (last copy, copies and space, machines with an old copy), the calendar, and one row per
// machine — its last copy, how many copies and how much space; a row opens the list of its copies.
import { Fragment, useMemo, useState } from 'react'
import { Archive, Database, Play, Loader2, Check, AlertTriangle, Lock, ChevronRight } from 'lucide-react'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'
import { useLocale, useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
import { formatAgo } from '@/lib/formatAgo'
import { useAggEntry } from '@/lib/useAggEntry'
import { useBackupRun } from '@/lib/useBackupRun'
import { useNow } from '@/lib/useNow'
import Stat from '@/components/dashboard/Stat'
import BackupCalendar, { dayKey } from './BackupCalendar'

const DAY = 86_400
const STALE_AFTER = 2 * DAY // a machine whose newest copy is older than this is "old"

interface Machine { key: string; name: string; sub: string; db: boolean; items: UnifiedBackup[]; last: number; size: number }

// `focus` (from /backups?vmid=N, e.g. the backup card of a container or VM) narrows the table to that machine and opens it
export default function BackupsView({ initialBackups, focus = null }: { initialBackups: UnifiedBackup[]; focus?: number | null }) {
  const tu = useTranslations('ui')
  const tb = useTranslations('backup')
  const locale = useLocale()
  const live = useAggEntry<UnifiedBackup[]>('normal.backups').data
  const backups = useMemo(() => (Array.isArray(live) ? live : initialBackups), [live, initialBackups])
  const guests = useAggEntry<{ vmid: number; name: string; type?: string }[]>('normal.guests').data
  const storages = useMemo(() => Array.from(new Set(backups.flatMap((b) => (b.volid ? [b.volid.split(':')[0]] : [])))), [backups])
  const [day, setDay] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(focus ? `vm${focus}` : null)
  const [only, setOnly] = useState<string | null>(focus ? `vm${focus}` : null)
  const { state: runPg, output: runOutput, run: triggerPgDump } = useBackupRun(5000)
  const runError = runPg === 'err' ? runOutput.trim().split('\n').slice(-4).join('\n') : null
  const now = useNow() / 1000

  const machines = useMemo<Machine[]>(() => {
    const m = new Map<string, UnifiedBackup[]>()
    for (const b of backups) {
      const k = b.kind === 'pg-dump' ? 'db' : `vm${b.vmid ?? '?'}`
      m.set(k, [...(m.get(k) ?? []), b])
    }
    return Array.from(m.entries()).map(([key, items]) => {
      const sorted = [...items].sort((a, b) => b.ctime - a.ctime)
      const db = key === 'db'
      const g = guests?.find((x) => `vm${x.vmid}` === key)
      return {
        key, db, items: sorted, last: sorted[0]?.ctime ?? 0, size: sorted.reduce((n, b) => n + b.size, 0),
        name: db ? tb('dbName') : g?.name ?? `VMID ${sorted[0]?.vmid ?? '?'}`,
        sub: db ? 'pg_dump' : `${sorted[0]?.vmid ?? '?'} · vzdump`,
      }
    }).sort((a, b) => Number(b.db) - Number(a.db) || a.name.localeCompare(b.name))
  }, [backups, guests, tb])

  const last = backups.reduce((n, b) => Math.max(n, b.ctime), 0)
  const total = backups.reduce((n, b) => n + b.size, 0)
  const stale = machines.filter((m) => now - m.last > STALE_AFTER)
  const visible = (m: Machine) => (day ? m.items.filter((b) => dayKey(new Date(b.ctime * 1000)) === day) : m.items)

  return (
    <div className="space-y-4">
      <section className="bg-surface border border-border rounded-xl p-4 grid grid-cols-2 md:grid-cols-4 gap-4">
        <Stat label={tb('sum.last')} value={last ? formatAgo(now - last, locale) : '—'} />
        <Stat label={tb('sum.copies')} value={`${backups.length} · ${formatBytes(total)}`} />
        <Stat label={tb('sum.machines')} value={String(machines.length)} />
        <Stat label={tb('sum.stale')} value={stale.length ? stale.map((m) => m.name).join(', ') : tb('sum.allFresh')} />
      </section>

      <BackupCalendar backups={backups} machines={machines.length} picked={day} onPick={setDay} />

      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto"><InfoHint text={tu('msg.retention', { storages: storages.join(', ') || '—' })} /></span>
        {only && <button type="button" onClick={() => { setOnly(null); history.replaceState(null, '', '/backups') }} className="px-2.5 py-1 text-xs rounded-sm border border-accent/40 text-accent">{machines.find(m => m.key === only)?.name ?? only.slice(2)} ✕</button>}
        {day && <button type="button" onClick={() => setDay(null)} className="px-2.5 py-1 text-xs rounded-sm border border-accent/40 text-accent">{tb('dayFilter')} ✕</button>}
        <button type="button" onClick={triggerPgDump} disabled={runPg === 'running'}
          className={`px-3 py-1.5 text-body rounded-sm border transition-colors flex items-center gap-1.5 ${runPg === 'err' ? 'bg-red-500/20 text-red-300 border-red-500/40' : 'border-accent/30 bg-accent/10 text-accent hover:bg-accent/20'} disabled:opacity-70`}>
          {runPg === 'running' ? <Loader2 size={12} className="animate-spin" /> : runPg === 'ok' ? <Check size={12} /> : runPg === 'err' ? <AlertTriangle size={12} /> : <Play size={12} />}
          {runPg === 'running' ? tb('running') : runPg === 'ok' ? tb('done') : runPg === 'err' ? tb('failed') : tb('runNow')}
        </button>
      </div>
      {runError && <div className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded-sm p-2 whitespace-pre-wrap">{runError}</div>}

      {machines.length === 0 ? (
        <div className="p-6 text-center text-xs text-text-muted bg-surface border border-border rounded-lg">{tu('msg.noBackups')}</div>
      ) : (
        <section className="bg-surface border border-border rounded-lg overflow-x-auto">
          <table className="w-full text-body">
            <thead>
              <tr className="text-left text-xs text-text-muted border-b border-border">
                <th className="px-3 py-2 font-normal">{tb('col.machine')}</th>
                <th className="px-3 py-2 font-normal">{tb('col.last')}</th>
                <th className="px-3 py-2 font-normal">{tb('col.copies')}</th>
                <th className="px-3 py-2 font-normal">{tb('col.size')}</th>
              </tr>
            </thead>
            <tbody>
              {machines.map((m) => {
                const rows = visible(m)
                if (day && rows.length === 0) return null
                if (only && m.key !== only) return null
                const old = now - m.last > STALE_AFTER
                const isOpen = open === m.key || !!day
                return (
                  <Fragment key={m.key}>
                    <tr className="border-b border-border/50 hover:bg-hover/5 cursor-pointer" onClick={() => setOpen(open === m.key ? null : m.key)}>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-2">
                          <ChevronRight size={12} className={`text-text-muted transition-transform ${isOpen ? 'rotate-90' : ''}`} />
                          {m.db ? <Database size={14} className="text-accent" /> : <Archive size={14} className="text-accent" />}
                          <span className="text-text-primary">{m.name}</span>
                          <span className="text-xs text-text-muted font-mono">{m.sub}</span>
                        </span>
                      </td>
                      <td className={`px-3 py-2 text-xs ${old ? 'text-yellow-300' : 'text-text-muted'}`}>
                        <span className="inline-flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${old ? 'status-dot-idle' : 'status-dot-up'}`} />{formatAgo(now - m.last, locale)}</span>
                      </td>
                      <td className="px-3 py-2 text-xs text-text-muted tabular-nums">{m.items.length}</td>
                      <td className="px-3 py-2 text-xs text-text-muted tabular-nums">{formatBytes(m.size)}</td>
                    </tr>
                    {isOpen && rows.map((b) => (
                      <tr key={b.name} className="border-b border-border/30 bg-background/40">
                        <td className="pl-12 pr-3 py-1.5 font-mono text-xs text-text-muted truncate max-w-[420px]" title={b.name}>
                          {b.name}{b.protected && <span className="ml-2 text-amber-400 inline-flex items-center gap-1"><Lock size={12} />{tu('msg.protected')}</span>}
                        </td>
                        <td className="px-3 py-1.5 text-xs text-text-muted tabular-nums">{new Date(b.ctime * 1000).toLocaleString(locale)}</td>
                        <td />
                        <td className="px-3 py-1.5 text-xs text-text-muted tabular-nums">{formatBytes(b.size)}</td>
                      </tr>
                    ))}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'kB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}
