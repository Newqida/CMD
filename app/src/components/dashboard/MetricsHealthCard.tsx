'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { useAggEntry } from '@/lib/useAggEntry'
import { Activity, CheckCircle2, XCircle, ChevronDown } from 'lucide-react'

// MetricsHealthCard — показывает scrape targets в Prometheus. Свёрнутый режим:
// «X/Y targets up» + expand. Развёрнутый: список DOWN targets (instance + job).
//
// Если down > 0 — красная рамка + автоматически expanded (важно чтобы не
// пропустить). Всё-up → зелёный, свёрнут по умолчанию.

interface Target {
  instance: string
  job:      string
  up:       0 | 1
  expected?: boolean
  vmid?:    number
}

interface Resp {
  total: number
  downCount: number
  unexpectedDownCount: number
  expectedDownCount:   number
  targets: Target[]
  down:    Target[]
  unexpectedDown: Target[]
  expectedDown:   Target[]
}

// Симпатичное имя instance для UI. Отсекает :port suffix.
function prettyInstance(inst: string): string {
  return inst.replace(/:\d+$/, '')
}

export default function MetricsHealthCard() {
  const tu = useTranslations('ui')
  const [manualExpand, setManualExpand] = useState<boolean | null>(null)
  const status = useAggEntry<Resp>('normal.targets')
  const data = status.data
  const loading = status.loading
  const err = Boolean(status.error)

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4 h-24 flex items-center justify-center">
        <span className="text-text-muted text-xs">{tu('loading')}</span>
      </div>
    )
  }

  if (err || !data) {
    return (
      <div className="bg-surface border border-yellow-400/40 rounded-xl p-4 flex items-center gap-2 text-xs text-yellow-400">
        <XCircle size={14} />
        {tu('dash.targetsDown')}
      </div>
    )
  }

  const { total, unexpectedDownCount, expectedDownCount, unexpectedDown, expectedDown } = data
  const allUp = unexpectedDownCount === 0 && expectedDownCount === 0
  const onlyExpectedDown = unexpectedDownCount === 0 && expectedDownCount > 0

  // Auto-expand только если что-то UNEXPECTED down. Expected (stopped VMs) не
  // считается тревогой, но всё равно показываем в свёрнутом badge.
  const expanded = manualExpand !== null ? manualExpand : unexpectedDownCount > 0

  const borderTone = unexpectedDownCount > 0 ? 'border-red-400/40'
                   : onlyExpectedDown        ? 'border-border'
                   : 'border-border'

  return (
    <div className={`bg-surface border ${borderTone} rounded-xl overflow-hidden`}>
      <div className="px-4 py-3 flex items-center gap-3">
        <Activity size={16} className={unexpectedDownCount > 0 ? 'text-red-400' : 'ic-network'} />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {tu('dash.metricsHealth')}
        </span>

        <div className="ml-auto flex items-center gap-3 text-xs">
          {allUp ? (
            <span className="flex items-center gap-1.5 text-accent">
              <CheckCircle2 size={13} />
              {tu('dash.targetsUp')} <span className="font-mono">{total}/{total}</span>
            </span>
          ) : (
            <>
              {unexpectedDownCount > 0 && (
                <span className="flex items-center gap-1.5 text-red-400 font-medium">
                  <XCircle size={13} />
                  {tu('dash.down')} <span className="font-mono">{unexpectedDownCount}</span>
                </span>
              )}
              {expectedDownCount > 0 && (
                <span
                  className="flex items-center gap-1.5 text-text-muted"
                  title={tu('dash.expectedDown')}
                >
                  {tu('dash.stoppedN')} <span className="font-mono">{expectedDownCount}</span>
                </span>
              )}
              <span className="text-text-muted/60 font-normal">
                · {tu('dash.total', { n: total })}
              </span>
            </>
          )}
          <button
            type="button"
            onClick={() => setManualExpand(!expanded)}
            className="text-text-muted/70 hover:text-text-primary transition-colors flex items-center gap-1"
            aria-expanded={expanded}
          >
            <span>{expanded ? 'hide' : 'show'}</span>
            <ChevronDown
              size={12}
              className={`transition-transform ${expanded ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>

      {expanded && (
        <div className="border-t border-border">
          {allUp ? (
            <div className="px-4 py-3 text-xs text-text-muted flex items-center gap-2">
              <CheckCircle2 size={12} className="text-accent" />
              {tu('dash.allTargetsOk')}
            </div>
          ) : (
            <>
              {unexpectedDown.length > 0 && (
                <ul className="divide-y divide-border/60">
                  {unexpectedDown.map(t => (
                    <li key={`u-${t.job}-${t.instance}`} className="px-4 py-2 flex items-center gap-3 text-xs">
                      <XCircle size={12} className="text-red-400 shrink-0" />
                      <span className="font-mono text-text-primary">{prettyInstance(t.instance)}</span>
                      <span className="text-text-muted/60">·</span>
                      <span className="text-text-muted font-mono text-[0.75rem]">job={t.job}</span>
                    </li>
                  ))}
                </ul>
              )}
              {expectedDown.length > 0 && (
                <div className="border-t border-border/60">
                  <div className="px-4 pt-2 pb-1 text-[0.6875rem] text-text-muted/70 uppercase tracking-wider flex items-center gap-1.5">
                    <span>{tu('dash.expectedDownTitle')}</span>
                  </div>
                  <ul className="divide-y divide-border/40">
                    {expectedDown.map(t => (
                      <li key={`e-${t.job}-${t.instance}`} className="px-4 py-1.5 flex items-center gap-3 text-xs opacity-60">
                        <span className="w-3 h-3 shrink-0 flex items-center justify-center">
                          <span className="w-1.5 h-1.5 rounded-full bg-text-muted/50"></span>
                        </span>
                        <span className="font-mono text-text-muted">{prettyInstance(t.instance)}</span>
                        {t.vmid && <span className="text-text-muted/50 text-[0.6875rem]">vmid {t.vmid}</span>}
                        <span className="text-text-muted/50">·</span>
                        <span className="text-text-muted/60 font-mono text-[0.75rem]">job={t.job}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
