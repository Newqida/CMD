'use client'

import { useNow } from '@/lib/useNow'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import type { AggSnapshot } from '@/lib/agg'
import { setEntries } from '@/lib/aggStore'
import { BellRing, ShieldCheck, VolumeX } from 'lucide-react'
import type { AmAlert, AmSilence, PromRuleGroup } from '@/lib/alertmanager'
import type { CmdAlertsSnapshot } from '@/lib/alertRules'
import { useAggEntry } from '@/lib/useAggEntry'
import CmdRules from './CmdRules'
import SilenceModal from './SilenceModal'
import { Chip, AlertRow, SilenceRow, GroupBlock, formatDuration } from './AlertRows'

interface Props {
  canEdit: boolean
  initialAlerts: AmAlert[]
  initialGroups: PromRuleGroup[]
  initialSilences?: AmSilence[]
}

type SeverityFilter = 'all' | 'critical' | 'warning'
type StateFilter    = 'all' | 'firing'   | 'inactive'

export default function AlertsView({ canEdit, initialAlerts, initialGroups, initialSilences = [] }: Props) {
  const t = useTranslations('alerts')
  const [sev, setSev]           = useState<SeverityFilter>('all')
  const [st, setSt]             = useState<StateFilter>('all')
  const [openGroup, setOpenGroup] = useState<string | null>(null)
  const [silenceTarget, setSilenceTarget] = useState<AmAlert | null>(null)

  // Data comes from the normal.alertsFull collector through the shared store (SSE); the server-rendered
  // lists are shown until the first snapshot arrives.
  const full = useAggEntry<{ alerts: AmAlert[]; groups: PromRuleGroup[]; silences: AmSilence[] }>('normal.alertsFull').data
  const alerts = full?.alerts ?? initialAlerts
  const groups = full?.groups ?? initialGroups
  const silences = full?.silences ?? initialSilences

  // After a silence is added or removed: re-read the store now instead of waiting for the next push.
  const refresh = async () => {
    try {
      const r = await fetch('/api/agg/normal', { cache: 'no-store' })
      if (r.ok) setEntries(((await r.json()) as AggSnapshot).entries ?? {})
    } catch { /* the next SSE push brings it anyway */ }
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
  const nowMs = useNow()
  const cmdActive = (cmd?.rules ?? [])
    .flatMap(r => r.matches.map(m => ({ rule: r, m })))
    .filter(({ rule }) => sev === 'all' || rule.severity === sev)
    .filter(({ m }) => st !== 'firing' || m.state === 'firing')
  const activeCount = filteredAlerts.length + cmdActive.length

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="flex items-center gap-2 text-body flex-wrap">
<div className="flex rounded-sm border border-border overflow-hidden">
        <Chip active={sev === 'all'}      onClick={() => setSev('all')}>{t('filters.allSeverity')}</Chip>
        <Chip active={sev === 'critical'} onClick={() => setSev('critical')} tone="red">{t('filters.critical')}</Chip>
        <Chip active={sev === 'warning'}  onClick={() => setSev('warning')}  tone="amber">{t('filters.warning')}</Chip>
        </div>
        <div className="flex rounded-sm border border-border overflow-hidden">
        <Chip active={st === 'all'}      onClick={() => setSt('all')}>{t('filters.allState')}</Chip>
        <Chip active={st === 'firing'}   onClick={() => setSt('firing')} tone="red">{t('filters.firing')}</Chip>
        </div>
      </div>

      {/* Active alerts */}
      <section className="bg-surface rounded-lg border border-border">
        <header className="px-4 py-2 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium">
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
                <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${rule.severity === 'critical' ? 'bg-red-500' : 'bg-amber-500'} ${m.state === 'firing' ? 'motion-safe:animate-pulse' : 'opacity-60'}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-body text-text-primary truncate">{rule.name}</span>
                    <span className="text-xs text-text-muted">{m.labels.instance ?? m.labels.job ?? ''}</span>
                    <span className="text-xs px-1.5 py-0.5 rounded-sm border border-border text-text-muted">CMD</span>
                    {m.state === 'pending' && <span className="text-body text-amber-400">{t('cmd.state.pending')}</span>}
                  </div>
                  <div className="text-xs text-text-muted mt-0.5 truncate">{rule.summary || `= ${Number(m.value.toFixed(2))}`}</div>
                </div>
                <span className="text-xs text-text-muted tabular-nums shrink-0">{formatDuration(Math.floor(nowMs / 1000 - m.since))}</span>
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
            <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium">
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

      {/* the rules of a Prometheus of one's own: shown where there is one */}
      {groups.length > 0 && <section className="bg-surface rounded-lg border border-border">
        <header className="px-4 py-2 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary text-sm font-medium">{t('rules.title')}</h2>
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
      </section>}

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







