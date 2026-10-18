'use client'

// The right column of the Summary: metric collection and alerts. Each card is a link to its Events tab;
// colour = the worst state. Alerts: Alertmanager + Prometheus rules + CMD's own rules (normal.cmdAlerts).

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Activity, BellRing, ChevronRight } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import type { CmdAlertsSnapshot } from '@/lib/alertRules'

interface TargetsResp { total: number; up: number; unexpectedDownCount: number; expectedDownCount: number; unexpectedDown: { instance: string; job: string }[] }
interface AlertsFull {
  alerts: { status: { state: string }; labels: Record<string, string> }[]
  groups: { rules: { type: string; state?: string; name: string }[] }[]
}

type Tone = 'ok' | 'warn' | 'bad' | 'none'
const TONE: Record<Tone, { border: string; text: string; dot: string }> = {
  ok: { border: 'border-border', text: 'text-accent', dot: 'bg-accent' },
  warn: { border: 'border-amber-400/40', text: 'text-amber-400', dot: 'bg-amber-400' },
  bad: { border: 'border-red-400/50', text: 'text-red-400', dot: 'bg-red-400 motion-safe:animate-pulse' },
  none: { border: 'border-border', text: 'text-text-muted', dot: 'bg-text-muted/50' },
}

function StatusCard({ href, icon: Icon, title, tone, value, sub }: {
  href: string; icon: typeof Activity; title: string; tone: Tone; value: string; sub: string
}) {
  const c = TONE[tone]
  return (
    <Link href={href} className={`group bg-surface border ${c.border} rounded-xl px-4 py-2.5 flex flex-col justify-center gap-0.5 flex-1 hover:bg-hover/5 transition-colors min-w-0`}>
      <div className="flex items-center gap-2">
        <Icon size={13} className={tone === 'ok' ? 'ic-network' : c.text} />
        <span className="text-text-muted text-xs">{title}</span>
        <ChevronRight size={13} className="ml-auto text-text-muted/50 group-hover:text-text-primary transition-colors text-xs" />
      </div>
      <div className="flex items-center gap-2">
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${c.dot}`} />
        <span className={`text-body font-mono ${c.text}`}>{value}</span>
      </div>
      <span className="text-xs text-text-muted truncate">{sub}</span>
    </Link>
  )
}

export default function OverviewStatus() {
  const t = useTranslations('dashboard.status')
  const targets = useAggEntry<TargetsResp>('normal.targets')
  const full = useAggEntry<AlertsFull>('normal.alertsFull').data
  const cmd = useAggEntry<CmdAlertsSnapshot>('normal.cmdAlerts').data

  // metric collection
  const tg = targets.data
  const mTone: Tone = !tg ? (targets.error ? 'warn' : 'none') : tg.unexpectedDownCount > 0 ? 'bad' : 'ok'
  const mValue = tg ? `${tg.up}/${tg.total}` : '—'
  const mSub = !tg ? (targets.error ? t('noPrometheus') : '…')
    : tg.unexpectedDownCount > 0 ? t('down', { list: tg.unexpectedDown.slice(0, 2).map(x => x.instance.replace(/:\d+$/, '')).join(', ') + (tg.unexpectedDown.length > 2 ? '…' : '') })
    : tg.expectedDownCount > 0 ? t('upStopped', { n: tg.expectedDownCount }) : t('allUp')

  // alerts: Alertmanager active (or Prometheus firing rules if Alertmanager is empty) + CMD
  const rules = (full?.groups ?? []).flatMap(g => g.rules).filter(r => r.type === 'alerting')
  const amActive = (full?.alerts ?? []).filter(a => a.status.state === 'active')
  const promFiring = rules.filter(r => r.state === 'firing')
  const firingNames = [
    ...(amActive.length ? amActive.map(a => a.labels.alertname ?? '?') : promFiring.map(r => r.name)),
    ...(cmd?.rules ?? []).filter(r => r.state === 'firing').map(r => r.name),
  ]
  const pending = rules.filter(r => r.state === 'pending').length + (cmd?.pending ?? 0)
  const firing = firingNames.length
  const totalRules = rules.length + (cmd?.total ?? 0)
  const aTone: Tone = !full && !cmd ? 'none' : firing > 0 ? 'bad' : pending > 0 ? 'warn' : 'ok'
  const aValue = firing > 0 ? t('firing', { n: firing }) : pending > 0 ? t('pending', { n: pending }) : t('quiet')
  const aSub = firing > 0 ? Array.from(new Set(firingNames)).slice(0, 3).join(', ')
    : t('rules', { n: totalRules })

  return (
    <div className="flex flex-col gap-3">
      <StatusCard href="/metrics" icon={Activity} title={t('metrics')} tone={mTone} value={mValue} sub={mSub} />
      <StatusCard href="/alerts" icon={BellRing} title={t('alerts')} tone={aTone} value={aValue} sub={aSub} />
    </div>
  )
}
