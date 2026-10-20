'use client'

// Rows of the Alerts page: an alert, a silence, a rule group and a rule, the filter chip.

import { useNow } from '@/lib/useNow'
import { useTranslations } from 'next-intl'
import { CircleDot, ChevronDown, VolumeX, X } from 'lucide-react'
import type { AmAlert, AmSilence, PromRuleGroup, PromRule } from '@/lib/alertmanager'

export function Chip({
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

export function AlertRow({ alert, onSilence }: { alert: AmAlert; onSilence: () => void }) {
  const t = useTranslations('alerts.silences')
  const sev = alert.labels.severity ?? 'unknown'
  const nowMs = useNow()
  const isActive = alert.status.state === 'active'
  const ageSec = Math.floor((nowMs - new Date(alert.startsAt).getTime()) / 1000)
  const isSilenced = alert.status.state === 'suppressed' || alert.status.silencedBy.length > 0

  const sevDot = sev === 'critical' ? 'bg-red-500'
              : sev === 'warning'  ? 'bg-amber-500'
              : 'bg-slate-500'

  return (
    <li className="px-4 py-3 flex items-start gap-3 group">
      <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${sevDot} ${isActive && !isSilenced ? 'motion-safe:animate-pulse' : ''}`} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-body text-text-primary truncate">
            {alert.labels.alertname}
          </span>
          <span className="text-xs text-text-muted">
            {alert.labels.instance ?? alert.labels.job ?? ''}
          </span>
          {isSilenced && (
            <span className="text-body text-amber-400 px-1.5 py-0.5 bg-amber-500/10 border border-amber-500/30 rounded-sm">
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
            className="opacity-0 group-hover:opacity-100 transition-opacity px-2 py-0.5 text-xs rounded-sm border border-border text-text-muted hover:text-amber-400 hover:border-amber-400/50 flex items-center gap-1"
            title={t('silenceTitle')}
          >
            <VolumeX size={12} /> {t('silence')}
          </button>
        )}
      </div>
    </li>
  )
}

export function SilenceRow({ silence, onUnsilence }: { silence: AmSilence; onUnsilence: () => void }) {
  const nowMs = useNow()
  const t = useTranslations('alerts.silences')
  const endsIn = Math.floor((new Date(silence.endsAt).getTime() - nowMs) / 1000)
  return (
    <li className="px-4 py-2.5 flex items-center gap-3 group">
      <VolumeX size={12} className="text-amber-400 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 flex-wrap">
          {silence.matchers.map((m, i) => (
            <code key={i} className="text-body text-text-primary bg-background px-1.5 py-0.5 rounded-sm border border-border">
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
        className="opacity-0 group-hover:opacity-100 transition-opacity px-2 py-0.5 text-xs rounded-sm border border-border text-text-muted hover:text-red-400 hover:border-red-400/50 flex items-center gap-1"
      >
        <X size={12} /> {t('unsilence')}
      </button>
    </li>
  )
}

export function GroupBlock({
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
      <CircleDot size={12} className={`${dotColor} shrink-0`} />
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

export function formatDuration(sec: number): string {
  if (sec < 0)      return '—'
  if (sec < 60)     return `${sec}s`
  if (sec < 3600)   return `${Math.floor(sec / 60)}m`
  if (sec < 86400)  return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`
}
