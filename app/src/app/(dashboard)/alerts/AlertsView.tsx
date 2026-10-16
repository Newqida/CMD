'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'
import { BellRing, ShieldCheck, CircleDot, ChevronDown, VolumeX, X } from 'lucide-react'
import type { AmAlert, AmSilence, PromRuleGroup, PromRule } from '@/lib/alertmanager'
import type { CmdAlertsSnapshot } from '@/lib/alertRules'
import { useAggEntry } from '@/lib/useAggEntry'
import CmdRules from './CmdRules'

interface Props {
  canEdit: boolean
  initialAlerts: AmAlert[]
  initialGroups: PromRuleGroup[]
  initialSilences?: AmSilence[]
}

type SeverityFilter = 'all' | 'critical' | 'warning'
type StateFilter    = 'all' | 'firing'   | 'inactive'
type Duration       = '1h'  | '4h' | '1d' | '1w'

export default function AlertsView({ canEdit, initialAlerts, initialGroups, initialSilences = [] }: Props) {
  const t = useTranslations('alerts')
  const [alerts,   setAlerts]   = useState(initialAlerts)
  const [groups,   setGroups]   = useState(initialGroups)
  const [silences, setSilences] = useState(initialSilences)
  const [sev, setSev]           = useState<SeverityFilter>('all')
  const [st, setSt]             = useState<StateFilter>('all')
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [silenceTarget, setSilenceTarget] = useState<AmAlert | null>(null)

  // Data comes from the normal.alertsFull collector (30s cadence).
  const { snap: normalSnap } = useAgg('normal')
  useEffect(() => {
    if (!normalSnap) return
    const entry = pick<{ alerts: typeof alerts; groups: typeof groups; silences: typeof silences }>(normalSnap, 'normal.alertsFull')
    if (!entry?.data) return
    setAlerts(entry.data.alerts ?? [])
    setGroups(entry.data.groups ?? [])
    setSilences(entry.data.silences ?? [])
  }, [normalSnap])

  // Manual reload after silence add/delete forces a re-read.
  const refresh = async () => {
    try {
      const r = await fetch('/api/agg/normal', { cache: 'no-store' })
      if (!r.ok) return
      const j = await r.json()
      const entries = j.entries ?? {}
      const e = entries['normal.alertsFull']
      if (e?.data) {
        setAlerts(e.data.alerts ?? [])
        setGroups(e.data.groups ?? [])
        setSilences(e.data.silences ?? [])
      }
    } catch { /* silent */ }
  }


  const filteredAlerts = alerts.filter(a => {
    if (sev !== 'all' && a.labels.severity !== sev) return false
    if (st === 'firing' && a.status.state !== 'active') return false
    if (st === 'inactive') return false
    return true
  })

  const activeSilences = silences.filter(s => s.status.state === 'active')

  // CMD rules that hold right now (firing and pending) — shown in the same "Active" list
  const cmd = useAggEntry<CmdAlertsSnapshot>('normal.cmdAlerts').data
  const cmdActive = (cmd?.rules ?? [])
    .flatMap(r => r.matches.map(m => ({ rule: r, m })))
    .filter(({ rule }) => sev === 'all' || rule.severity === sev)
    .filter(({ m }) => st !== 'firing' || m.state === 'firing')
  const activeCount = filteredAlerts.length + cmdActive.length

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex items-center gap-2 text-body flex-wrap">
<div className="flex rounded border border-border overflow-hidden">
        <Chip active={sev === 'all'}      onClick={() => setSev('all')}>{t('filters.allSeverity')}</Chip>
        <Chip active={sev === 'critical'} onClick={() => setSev('critical')} tone="red">{t('filters.critical')}</Chip>
        <Chip active={sev === 'warning'}  onClick={() => setSev('warning')}  tone="amber">{t('filters.warning')}</Chip>
        </div>
        <div className="flex rounded border border-border overflow-hidden">
        <Chip active={st === 'all'}      onClick={() => setSt('all')}>{t('filters.allState')}</Chip>
        <Chip active={st === 'firing'}   onClick={() => setSt('firing')} tone="red">{t('filters.firing')}</Chip>
        </div>
      </div>

      {/* Active alerts */}
      <section className="bg-surface rounded-lg border border-border">
        <header className="px-4 py-2 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium uppercase tracking-wide">
            <BellRing size={14} className="text-accent" />
            {t('active.title')}
          </h2>
          <span className="text-xs text-text-muted">{activeCount}</span>
        </header>
        {activeCount === 0 ? (
          <div className="p-6 text-center text-xs text-text-muted flex flex-col items-center gap-2">
            <ShieldCheck size={24} className="text-emerald-400" />
            {t('active.empty')}
          </div>
        ) : (
          <ul className="divide-y divide-border">
            {cmdActive.map(({ rule, m }, i) => (
              <li key={`cmd-${rule.id}-${i}`} className="px-4 py-3 flex items-start gap-3">
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${rule.severity === 'critical' ? 'bg-red-500' : 'bg-amber-500'} ${m.state === 'firing' ? 'animate-pulse' : 'opacity-60'}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-body text-text-primary truncate">{rule.name}</span>
                    <span className="text-xs text-text-muted">{m.labels.instance ?? m.labels.job ?? ''}</span>
                    <span className="text-xs px-1.5 py-0.5 rounded border border-border text-text-muted">CMD</span>
                    {m.state === 'pending' && <span className="text-body text-amber-400">{t('cmd.state.pending')}</span>}
                  </div>
                  <div className="text-xs text-text-muted mt-0.5 truncate">{rule.summary || `= ${Number(m.value.toFixed(2))}`}</div>
                </div>
                <span className="text-xs text-text-muted tabular-nums shrink-0">{formatDuration(Math.floor(Date.now() / 1000 - m.since))}</span>
              </li>
            ))}
            {filteredAlerts.map(a => (
              <AlertRow
                key={a.fingerprint}
                alert={a}
                onSilence={() => setSilenceTarget(a)}
              />
            ))}
          </ul>
        )}
      </section>

      {/* Active silences */}
      {activeSilences.length > 0 && (
        <section className="bg-surface rounded-lg border border-border">
          <header className="px-4 py-2 border-b border-border flex items-center justify-between">
            <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium uppercase tracking-wide">
              <VolumeX size={14} className="text-amber-400" />
              {t('silences.title')}
            </h2>
            <span className="text-xs text-text-muted">{activeSilences.length}</span>
          </header>
          <ul className="divide-y divide-border">
            {activeSilences.map(s => (
              <SilenceRow key={s.id} silence={s} onUnsilence={async () => {
                await fetch(`/api/alerts/silence?id=${s.id}`, { method: 'DELETE' })
                refresh()
              }} />
            ))}
          </ul>
        </section>
      )}

      {/* CMD's own rules */}
      <CmdRules canEdit={canEdit} />

      {/* Prometheus rules */}
      <section className="bg-surface rounded-lg border border-border">
        <header className="px-4 py-2 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('rules.title')}</h2>
          <span className="text-xs text-text-muted">
            {t('rules.count', {
              rules: groups.reduce((n, g) => n + g.rules.filter(r => r.type === 'alerting').length, 0),
              groups: groups.length,
            })}
          </span>
        </header>
        <div className="divide-y divide-border">
          {groups.map(g => (
            <GroupBlock
              key={g.file + g.name}
              group={g}
              isOpen={openGroup === g.name}
              onToggle={() => setOpenGroup(openGroup === g.name ? null : g.name)}
            />
          ))}
        </div>
      </section>

      {/* Silence modal */}
      {silenceTarget && (
        <SilenceModal
          alert={silenceTarget}
          onClose={() => setSilenceTarget(null)}
          onCreated={() => { setSilenceTarget(null); refresh() }}
        />
      )}
    </div>
  )
}

// -------------------------------------------------------------------

function Chip({
  children, active, onClick, tone,
}: { children: React.ReactNode; active: boolean; onClick: () => void; tone?: 'red' | 'amber' }) {
  // a segment of a segmented switch (the group is wrapped in a bordered box)
  const activeClasses = tone === 'red' ? 'bg-red-500/15 text-red-300' : tone === 'amber' ? 'bg-amber-500/15 text-amber-300' : 'bg-accent/15 text-accent'
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-1.5 py-0.5 text-[0.6875rem] leading-4 font-mono transition-colors ${
        active ? activeClasses : 'text-text-muted hover:text-text-primary'
      }`}
    >
      {children}
    </button>
  )
}

function AlertRow({ alert, onSilence }: { alert: AmAlert; onSilence: () => void }) {
  const t = useTranslations('alerts.silences')
  const sev = alert.labels.severity ?? 'unknown'
  const isActive = alert.status.state === 'active'
  const ageSec = Math.floor((Date.now() - new Date(alert.startsAt).getTime()) / 1000)
  const isSilenced = alert.status.state === 'suppressed' || alert.status.silencedBy.length > 0

  const sevDot = sev === 'critical' ? 'bg-red-500'
              : sev === 'warning'  ? 'bg-amber-500'
              : 'bg-slate-500'

  return (
    <li className="px-4 py-3 flex items-start gap-3 group">
      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${sevDot} ${isActive && !isSilenced ? 'animate-pulse' : ''}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-body text-text-primary truncate">
            {alert.labels.alertname}
          </span>
          <span className="text-xs text-text-muted">
            {alert.labels.instance ?? alert.labels.job ?? ''}
          </span>
          {isSilenced && (
            <span className="text-body text-amber-400 px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/30 rounded">
              {t('silenced')}
            </span>
          )}
        </div>
        <div className="text-xs text-text-muted mt-0.5 truncate">
          {alert.annotations.description ?? alert.annotations.summary ?? '—'}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <span className="text-xs text-text-muted tabular-nums">{formatDuration(ageSec)}</span>
        {!isSilenced && (
          <button
            type="button"
            onClick={onSilence}
            className="opacity-0 group-hover:opacity-100 transition-opacity px-2 py-0.5 text-xs rounded border border-border text-text-muted hover:text-amber-400 hover:border-amber-400/50 flex items-center gap-1"
            title={t('silenceTitle')}
          >
            <VolumeX size={10} /> {t('silence')}
          </button>
        )}
      </div>
    </li>
  )
}

function SilenceRow({ silence, onUnsilence }: { silence: AmSilence; onUnsilence: () => void }) {
  const t = useTranslations('alerts.silences')
  const endsIn = Math.floor((new Date(silence.endsAt).getTime() - Date.now()) / 1000)
  return (
    <li className="px-4 py-2.5 flex items-center gap-3 group">
      <VolumeX size={12} className="text-amber-400 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          {silence.matchers.map((m, i) => (
            <code key={i} className="text-body text-text-primary bg-background px-1.5 py-0.5 rounded border border-border">
              {`${m.name}${m.isRegex ? '=~' : '='}"${m.value}"`}
            </code>
          ))}
        </div>
        <div className="text-xs text-text-muted mt-1 truncate">
          {silence.comment} · {t('by')} <span className="text-text-primary">{silence.createdBy}</span>
        </div>
      </div>
      <span className="text-xs text-text-muted shrink-0 tabular-nums">
        {t('endsIn', { duration: formatDuration(endsIn) })}
      </span>
      <button
        type="button"
        onClick={onUnsilence}
        className="opacity-0 group-hover:opacity-100 transition-opacity px-2 py-0.5 text-xs rounded border border-border text-text-muted hover:text-red-400 hover:border-red-400/50 flex items-center gap-1"
      >
        <X size={10} /> {t('unsilence')}
      </button>
    </li>
  )
}

function SilenceModal({
  alert, onClose, onCreated,
}: { alert: AmAlert; onClose: () => void; onCreated: () => void }) {
  const t = useTranslations('alerts.modal')
  const [duration, setDuration] = useState<Duration>('1h')
  const [comment, setComment]   = useState('')
  const [busy, setBusy]         = useState(false)
  const [error, setError]       = useState<string | null>(null)

  // Default matcher: alertname + instance (if present).
  const matchers = [
    { name: 'alertname', value: alert.labels.alertname, isRegex: false, isEqual: true },
    ...(alert.labels.instance
      ? [{ name: 'instance', value: alert.labels.instance, isRegex: false, isEqual: true }]
      : []),
  ]

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/alerts/silence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchers, duration, comment }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error ?? `HTTP ${r.status}`)
      }
      onCreated()
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
      <div className="bg-surface border border-border rounded-lg max-w-md w-full">
        <header className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium uppercase tracking-wide">
            <VolumeX size={14} className="text-amber-400" /> {t('title')}
          </h2>
          <button onClick={onClose} className="text-text-muted hover:text-text-primary text-xs"><X size={16} /></button>
        </header>
        <div className="p-4 space-y-4">
          <div>
            <div className="text-xs text-text-muted mb-1.5">{t('matchers')}</div>
            <div className="flex flex-wrap gap-1.5">
              {matchers.map((m, i) => (
                <code key={i} className="text-body text-text-primary bg-background px-2 py-1 rounded border border-border">
                  {`${m.name}="${m.value}"`}
                </code>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs text-text-muted mb-1.5">{t('duration')}</div>
            <div className="flex gap-1.5">
              {(['1h', '4h', '1d', '1w'] as Duration[]).map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDuration(d)}
                  className={`px-3 py-1.5 rounded text-body border transition-colors ${
                    duration === d
                      ? 'bg-accent/20 text-accent border-accent/40'
                      : 'border-border text-text-muted hover:text-text-primary'
                  }`}
                >{d}</button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-text-muted mb-1.5 block">{t('commentLabel')}</label>
            <input
              type="text"
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder={t('commentPlaceholder')}
              className="w-full bg-background border border-border rounded px-2 py-1.5 text-body text-text-primary"
            />
          </div>

          {error && <div className="text-body text-red-400">{error}</div>}
        </div>
        <footer className="px-4 py-3 border-t border-border flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 text-xs rounded border border-border text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
          >{t('cancel')}</button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="px-3 py-1.5 text-body rounded border border-accent/40 bg-accent/20 text-accent hover:bg-accent/30 transition-colors disabled:opacity-70 flex items-center gap-1.5"
          >
            {busy ? t('submitting') : t('submit')}
          </button>
        </footer>
      </div>
    </div>
  )
}

function GroupBlock({
  group, isOpen, onToggle,
}: { group: PromRuleGroup; isOpen: boolean; onToggle: () => void }) {
  const alerting = group.rules.filter(r => r.type === 'alerting')
  const firing = alerting.filter(r => r.state === 'firing').length
  const pending = alerting.filter(r => r.state === 'pending').length

  return (
    <div>
      <button
        type="button"
        onClick={onToggle}
        className="w-full px-4 py-2 flex items-center gap-3 hover:bg-hover/50 transition-colors"
      >
        <ChevronDown size={14} className={`text-text-muted transition-transform ${isOpen ? '' : '-rotate-90'} text-xs`} />
        <span className="text-body text-text-primary">{group.name}</span>
        <span className="text-xs text-text-muted">({alerting.length})</span>
        <div className="flex-1" />
        {firing > 0 && <span className="text-body text-red-300">🔥 {firing}</span>}
        {pending > 0 && <span className="text-body text-amber-300">◔ {pending}</span>}
      </button>
      {isOpen && (
        <ul className="px-4 pb-3 pl-11 space-y-1.5 border-t border-border/50">
          {alerting.map(r => <RuleRow key={r.name} rule={r} />)}
        </ul>
      )}
    </div>
  )
}

function RuleRow({ rule }: { rule: PromRule }) {
  const state = rule.state ?? 'inactive'
  const dotColor = state === 'firing'  ? 'text-red-400'
                 : state === 'pending' ? 'text-amber-400'
                 : 'text-emerald-400'
  const sev = rule.labels.severity ?? '—'

  return (
    <li className="flex items-center gap-2 text-body pt-1.5">
      <CircleDot size={10} className={`${dotColor} shrink-0`} />
      <span className="text-text-primary">{rule.name}</span>
      <span className="text-text-muted text-xs">·</span>
      <span className="text-text-muted text-xs">{sev}</span>
      <span className="text-text-muted text-xs">·</span>
      <span className="text-text-muted truncate text-xs">
        {rule.annotations.summary ?? rule.query}
      </span>
    </li>
  )
}

function formatDuration(sec: number): string {
  if (sec < 0)      return '—'
  if (sec < 60)     return `${sec}s`
  if (sec < 3600)   return `${Math.floor(sec / 60)}m`
  if (sec < 86400)  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`
}
