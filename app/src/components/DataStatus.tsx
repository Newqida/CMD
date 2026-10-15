'use client'

// Общий бейдж «в каком состоянии данные из агрегатора».
// Каждая карточка вызывает useAggEntry(key), передаёт полученный status сюда,
// и мы решаем что показать: loading / stale / error / missing / configured=false.
// Живой data → возвращает null (карточка сама рисует нормальный UI).

import { useTranslations } from 'next-intl'
import type { AggEntryStatus } from '@/lib/useAggEntry'
import { AlertTriangle, CircleDashed, Clock, Ban } from 'lucide-react'

function fmtAge(sec: number | null): string {
  if (sec == null) return '—'
  if (sec < 60) return `${sec}s`
  if (sec < 3600) return `${Math.floor(sec / 60)}m`
  return `${Math.floor(sec / 3600)}h`
}

interface Props {
  status: AggEntryStatus<unknown>
  /** Если задано, error/stale не рендерятся, пока `data` есть — только tooltip. */
  compact?: boolean
  /** Порог "устаревания" в секундах (по умолчанию — авто по level). */
  staleAfterSec?: number
}

/**
 * Возвращает null если данные свежие и без ошибок — в остальных случаях
 * рендерит цветной чип (правый верхний угол карточки).
 */
export default function DataStatus({ status, compact, staleAfterSec }: Props) {
  const tu = useTranslations('ui')
  if (status.loading) {
    return (
      <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1"
            style={{ background: 'rgb(var(--hover) / 0.05)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.waiting')}>
        <CircleDashed size={9} className="animate-spin" />
        {tu('ds.loading')}
      </span>
    )
  }

  if (!status.configured) {
    return (
      <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1"
            style={{ background: 'rgb(var(--text-muted) / 0.15)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.notConfiguredTip')}>
        <Ban size={9} />
        {tu('ds.notConfigured')}
      </span>
    )
  }

  if (!status.exists) {
    return (
      <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1"
            style={{ background: 'rgb(var(--text-muted) / 0.15)', color: 'rgb(var(--text-muted))' }}
            title={tu('ds.noDataTip')}>
        <CircleDashed size={9} />
        {tu('ds.noData')}
      </span>
    )
  }

  if (status.error) {
    return (
      <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1"
            style={{ background: 'rgb(var(--c-bad) / 0.15)', color: 'rgb(var(--c-bad))' }}
            title={tu('ds.errorTip', { e: status.error })}>
        <AlertTriangle size={9} />
        {tu('ds.error')}
      </span>
    )
  }

  const isStale = status.stale || (staleAfterSec != null && (status.ageSec ?? 0) > staleAfterSec)
  if (isStale) {
    return (
      <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1"
            style={{ background: 'rgb(var(--c-warn) / 0.15)', color: 'rgb(var(--c-warn))' }}
            title={status.stale ? tu('ds.failedTick') : tu('ds.staleTip', { age: fmtAge(status.ageSec) })}>
        <Clock size={9} />
        {tu('ds.stale')} · {fmtAge(status.ageSec)}
      </span>
    )
  }

  if (compact) return null
  // fresh: рендерим тонкий age-chip только если > 5s (иначе шум)
  if ((status.ageSec ?? 0) <= 5) return null
  return (
    <span className="lg-mono text-[0.6875rem] px-1.5 py-0.5 rounded flex items-center gap-1 opacity-60"
          style={{ color: 'rgb(var(--text-muted))' }}
          title={tu('ds.updated', { age: fmtAge(status.ageSec) })}>
      <Clock size={9} />
      {fmtAge(status.ageSec)}
    </span>
  )
}
