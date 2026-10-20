'use client'

// Backup calendar for the last 5 weeks, Monday first: each day shows how many copies were made and how many of the
// machines that have backups were covered. Click a day to filter the list below to it.
import { useLocale, useTranslations } from 'next-intl'
import { CalendarDays } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'

const WEEKS = 5
export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

export default function BackupCalendar({ backups, machines, picked, onPick }: {
  backups: UnifiedBackup[]; machines: number; picked: string | null; onPick: (day: string | null) => void
}) {
  const t = useTranslations('backup.calendar')
  const locale = useLocale()
  const byDay = new Map<string, { n: number; who: Set<string> }>()
  for (const b of backups) {
    const k = dayKey(new Date(b.ctime * 1000))
    const e = byDay.get(k) ?? { n: 0, who: new Set<string>() }
    e.n++
    e.who.add(b.kind === 'pg-dump' ? 'db' : String(b.vmid))
    byDay.set(k, e)
  }
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const start = new Date(today); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (WEEKS - 1) * 7)
  const days = Array.from({ length: WEEKS * 7 }, (_, i) => { const d = new Date(start); d.setDate(start.getDate() + i); return d })
  const weekday = (i: number) => new Date(2024, 0, 1 + i).toLocaleDateString(locale, { weekday: 'short' }) // 2024-01-01 is a Monday

  const tone = (e?: { who: Set<string> }) =>
    !e ? 'border-border bg-background text-text-muted'
      : e.who.size >= machines ? 'border-accent/60 bg-accent/15 text-accent'
        : 'border-yellow-400/60 bg-yellow-400/10 text-yellow-300'

  return (
    <section className="bg-surface border border-border rounded-xl p-4">
      <header className="flex flex-wrap items-center gap-2 mb-3">
        <CalendarDays size={16} className="ic-storage" />
        <h2 className="text-text-primary  text-sm font-medium">{t('title')}</h2>
        <InfoHint text={t('hint')} guide="backups" />
        <span className="ml-auto flex flex-wrap items-center gap-3 text-xs text-text-muted">
          <Legend cls="border-accent/60 bg-accent/15" label={t('both')} />
          <Legend cls="border-yellow-400/60 bg-yellow-400/10" label={t('one')} />
          <Legend cls="border-border bg-background" label={t('none')} />
        </span>
      </header>
      <div className="grid grid-cols-7 gap-1.5 max-w-xl">
        {Array.from({ length: 7 }, (_, i) => <div key={i} className="text-center text-[11px] text-text-muted capitalize">{weekday(i)}</div>)}
        {days.map((day) => {
          const k = dayKey(day)
          const e = byDay.get(k)
          const future = day > today
          const isToday = day.getTime() === today.getTime()
          const label = `${day.toLocaleDateString(locale)} — ${e ? t('tip', { n: e.n, covered: e.who.size, total: machines }) : t('none')}`
          if (future) return <span key={k} />
          return (
            <button key={k} type="button" title={label} aria-label={label} aria-pressed={picked === k} onClick={() => onPick(picked === k ? null : k)}
              className={`h-12 rounded-md border px-1.5 py-1 flex flex-col items-start justify-between text-left transition-colors hover:brightness-125 ${tone(e)} ${picked === k ? 'ring-2 ring-accent' : isToday ? 'ring-1 ring-text-muted' : ''}`}>
              <span className="text-[10px] tabular-nums opacity-80">{day.getDate() === 1 || day.getTime() === start.getTime() ? day.toLocaleDateString(locale, { day: 'numeric', month: 'short' }) : day.getDate()}</span>
              {e && <span className="text-xs font-medium tabular-nums">{e.who.size}/{machines}</span>}
            </button>
          )
        })}
      </div>
    </section>
  )
}

const Legend = ({ cls, label }: { cls: string; label: string }) => (
  <span className="flex items-center gap-1"><span className={`h-2.5 w-2.5 rounded-xs border ${cls}`} />{label}</span>
)
