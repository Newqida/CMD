'use client'

// Backups: a summary, a year of them, CMD's own plans, and one row per machine — its last copy, how many copies and
// how much space; a row opens the list of its copies. Every Proxmox the reader may see is here, not only the hub's own.
import { Fragment, useCallback, useEffect, useState } from 'react'
import { Archive, Database, Play, Loader2, Check, AlertTriangle, Lock, ChevronRight } from 'lucide-react'
import { useLocale, useTranslations } from 'next-intl'
import { formatAgo } from '@/lib/formatAgo'
import { useAggEntry } from '@/lib/useAggEntry'
import { useBackupRun } from '@/lib/useBackupRun'
import { useNow } from '@/lib/useNow'
import { useRole } from '@/hooks/useRole'
import { dayIn } from '@/lib/backupTime'
import type { BackupsPage, CopyRow, MachineRow } from '@/lib/backupPage'
import type { BackupTick } from '@/lib/backupPlans'
import Stat from '@/components/dashboard/Stat'
import BackupCalendar from './BackupCalendar'
import OwnBackups from './OwnBackups'
import { formatBytes } from './bytes'

const DAY = 86_400
const STALE_AFTER = 2 * DAY // a machine whose newest copy is older than this is "old"
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

// `focus` (from /backups?vmid=N, e.g. the backup card of a container or VM) narrows the table to that machine and opens it
export default function BackupsView({ focus = null }: { focus?: number | null }) {
  const tu = useTranslations('ui')
  const tb = useTranslations('backup')
  const locale = useLocale()
  const { isAdmin } = useRole()
  const [data, setData] = useState<BackupsPage | null>(null)
  const [failed, setFailed] = useState(false)
  const [day, setDay] = useState<string | null>(null)
  const [ofDay, setOfDay] = useState<{ day: string; rows: Record<string, CopyRow[]> } | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [only, setOnly] = useState<number | null>(focus)
  const [bare, setBare] = useState(false)
  const { state: runPg, output: runOutput, run: triggerPgDump } = useBackupRun(5000)
  const runError = runPg === 'err' ? runOutput.trim().split('\n').slice(-4).join('\n') : null
  const now = useNow() / 1000

  const load = useCallback(async () => {
    const r = await fetch(`/api/backups?tz=${encodeURIComponent(zone())}`).catch(() => null)
    if (r?.ok) setData(await r.json() as BackupsPage)
    setFailed(!r?.ok)
  }, [])
  // fetched when the hub says a copy was queued or finished, and once a minute for what others made
  const tick = useAggEntry<BackupTick>('normal.backupPlans').data
  const said = `${tick?.pending ?? ''}|${tick?.finished ?? ''}`
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the answer of the hub, not a state derived here
    void load()
    const timer = setInterval(() => void load(), 60_000)
    return () => clearInterval(timer)
  }, [load, said, runPg])
  useEffect(() => {
    if (!day) return
    let here = true
    fetch(`/api/backups/day?day=${day}&tz=${encodeURIComponent(zone())}`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))
      .then((rows: Record<string, CopyRow[]>) => { if (here) setOfDay({ day, rows }) })
    return () => { here = false }
  }, [day])

  if (!data) return <div className="p-6 text-center text-xs text-text-muted bg-surface border border-border rounded-lg">{failed ? tb('noAnswer') : tu('loading')}</div>

  const name = (m: MachineRow) => (m.type === 'db' ? tb('dbName') : m.name)
  const last = (m: MachineRow) => (m.copies[0]?.at ?? 0) / 1000
  const copied = data.machines.filter((m) => m.copies.length > 0)
  const none = data.machines.filter((m) => m.copies.length === 0)
  const copies = copied.flatMap((m) => m.copies)
  const newest = copied.reduce((n, m) => Math.max(n, last(m)), 0)
  const stale = copied.filter((m) => now - last(m) > STALE_AFTER)
  const manyHosts = data.hosts.length > 1
  const dayRows = day && ofDay?.day === day ? ofDay.rows : null
  const rowsOf = (m: MachineRow) => (day ? dayRows?.[m.key] ?? [] : m.copies)
  const focused = only !== null ? data.machines.filter((m) => m.vmid === only) : null
  const listed = (focused ?? (day ? data.machines : copied)).filter((m) => !day || rowsOf(m).length > 0)

  const row = (m: MachineRow) => {
    const rows = rowsOf(m), at = last(m), old = now - at > STALE_AFTER
    const isOpen = open === m.key || !!day || (focused !== null && open === null)
    return (
      <Fragment key={m.key}>
        <tr className="border-b border-border/50 hover:bg-hover/5 cursor-pointer" onClick={() => setOpen(isOpen ? '' : m.key)}>
          <td className="px-3 py-2">
            <span className="flex items-center gap-2">
              <ChevronRight size={12} className={`text-text-muted shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''}`} />
              {m.type === 'db' ? <Database size={14} className="text-accent shrink-0" /> : <Archive size={14} className={`shrink-0 ${m.copies.length ? 'text-accent' : 'text-text-muted'}`} />}
              <span className="text-text-primary">{name(m)}</span>
              <span className="text-xs text-text-muted font-mono">{m.type === 'db' ? 'pg_dump' : m.vmid}</span>
              {manyHosts && m.type !== 'db' && <span className="text-xs text-text-muted">{m.hostName}</span>}
            </span>
          </td>
          <td className={`px-3 py-2 text-xs whitespace-nowrap ${old ? 'text-warn' : 'text-text-muted'}`}>
            {m.copies.length ? <span className="inline-flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${old ? 'status-dot-idle' : 'status-dot-up'}`} />{formatAgo(now - at, locale)}</span> : tb('noCopy')}
          </td>
          <td className="px-3 py-2 text-xs text-text-muted tabular-nums">{m.copies.length}</td>
          <td className="px-3 py-2 text-xs text-text-muted tabular-nums whitespace-nowrap">{formatBytes(m.copies.reduce((n, c) => n + c.size, 0))}</td>
        </tr>
        {isOpen && rows.map((c) => (
          <tr key={c.id} className="border-b border-border/30 bg-background/40">
            <td className="px-3 py-1.5 font-mono text-xs text-text-muted truncate max-w-[420px]" title={c.name}>
              <span className={`ml-9 ${c.gone ? 'line-through opacity-70' : ''}`}>{c.name}</span>
              {c.storage && <span className="ml-2 opacity-80">{c.storage}</span>}
              {c.own && m.type !== 'db' && <span className="ml-2 text-accent">CMD</span>}
              {c.gone && <span className="ml-2">{tb('gone')}</span>}
              {c.protected && <span className="ml-2 text-warn inline-flex items-center gap-1"><Lock size={12} />{tu('msg.protected')}</span>}
            </td>
            <td className="px-3 py-1.5 text-xs text-text-muted tabular-nums whitespace-nowrap">{new Date(c.at).toLocaleString(locale)}</td>
            <td />
            <td className="px-3 py-1.5 text-xs text-text-muted tabular-nums whitespace-nowrap">{formatBytes(c.size)}</td>
          </tr>
        ))}
      </Fragment>
    )
  }

  return (
    <div className="space-y-4">
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label={tb('sum.last')} value={newest ? formatAgo(now - newest, locale) : '—'} />
        <Stat label={tb('sum.copies')} value={`${copies.length} · ${formatBytes(copies.reduce((n, c) => n + c.size, 0))}`} />
        <Stat label={tb('sum.machines')} value={tb('sum.of', { n: copied.length, total: data.machines.length })} />
        <Stat label={tb('sum.stale')} value={stale.length > 2 ? tb('own.some', { n: stale.length }) : stale.length ? stale.map(name).join(', ') : copied.length ? tb('sum.allFresh') : '—'} tone={stale.length ? 'text-warn' : undefined} />
      </section>

      <BackupCalendar days={data.days} today={dayIn(now * 1000, zone())} picked={day} onPick={setDay} />

      <OwnBackups data={data} reload={load} />

      <div className="flex flex-wrap items-center gap-2">
        {only !== null && <button type="button" onClick={() => { setOnly(null); setOpen(null); history.replaceState(null, '', '/backups') }} className="px-2.5 py-1 text-xs rounded-sm border border-accent/40 text-accent">{focused?.[0]?.name ?? only} ✕</button>}
        {day && <button type="button" onClick={() => setDay(null)} className="px-2.5 py-1 text-xs rounded-sm border border-accent/40 text-accent">{new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' })} ✕</button>}
        {isAdmin && (
          <button type="button" onClick={triggerPgDump} disabled={runPg === 'running'} title={tb('runNowHint')}
            className={`ml-auto px-3 py-1.5 text-body rounded-sm border transition-colors flex items-center gap-1.5 ${runPg === 'err' ? 'bg-red-500/20 text-red-300 border-red-500/40' : 'border-accent/30 bg-accent/10 text-accent hover:bg-accent/20'} disabled:opacity-70`}>
            {runPg === 'running' ? <Loader2 size={12} className="animate-spin" /> : runPg === 'ok' ? <Check size={12} /> : runPg === 'err' ? <AlertTriangle size={12} /> : <Play size={12} />}
            {runPg === 'running' ? tb('running') : runPg === 'ok' ? tb('done') : runPg === 'err' ? tb('failed') : tb('runNow')}
          </button>
        )}
      </div>
      {runError && <div className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded-sm p-2 whitespace-pre-wrap">{runError}</div>}

      {listed.length === 0 && (day || !none.length || focused) ? (
        <div className="p-6 text-center text-xs text-text-muted bg-surface border border-border rounded-lg">{day ? (dayRows ? tb('calendar.none') : tu('loading')) : tu('msg.noBackups')}</div>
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
              {listed.map(row)}
              {!day && !focused && none.length > 0 && (
                <tr className="border-b border-border/50">
                  <td colSpan={4} className="px-3 py-2">
                    <button type="button" aria-expanded={bare} onClick={() => setBare(!bare)} className="flex items-center gap-2 text-xs text-text-muted hover:text-text-primary">
                      <ChevronRight size={12} className={`transition-transform ${bare ? 'rotate-90' : ''}`} />{tb('withoutCopies', { n: none.length })}
                    </button>
                  </td>
                </tr>
              )}
              {!day && !focused && bare && none.map(row)}
            </tbody>
          </table>
        </section>
      )}
    </div>
  )
}
