'use client'

// A year of backups the way GitHub draws a year of commits: a column is a week, a row is a day of the week, Monday
// first; the more copies were made that day, the fuller the colour. A day with a failed copy has a red frame.
import { useEffect, useMemo, useRef } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { CalendarDays } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { DayRow } from '@/lib/backupPage'
import { calendarWeeks, levelOf } from '@/lib/backupCalendar'
import { formatBytes } from './bytes'

const FILL = ['bg-hover/[0.06]', 'bg-accent/25', 'bg-accent/50', 'bg-accent/75', 'bg-accent']

export default function BackupCalendar({ days, today, picked, onPick }: {
  days: Record<string, DayRow>; today: string; picked: string | null; onPick: (day: string | null) => void
}) {
  const t = useTranslations('backup.calendar')
  const locale = useLocale()
  const weeks = useMemo(() => calendarWeeks(today), [today])
  const most = useMemo(() => Math.max(0, ...Object.values(days).map((d) => d.copies)), [days])
  const total = weeks.flat().reduce((n, d) => n + (d ? days[d]?.copies ?? 0 : 0), 0)
  // on a phone the year is wider than the screen: it opens on today, not on last year
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (box.current) box.current.scrollLeft = box.current.scrollWidth }, [])

  const date = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00Z`).toLocaleDateString(locale, { timeZone: 'UTC', ...o })
  // a month is named over the first week that begins in it; the first column only if the month lasts there
  const month = (i: number) => {
    const d = weeks[i][0], next = weeks[i + 1]?.[0], before = weeks[i - 1]?.[0]
    if (!d || (before && before.slice(0, 7) === d.slice(0, 7))) return null
    if (i === 0 && [next, weeks[i + 2]?.[0]].some((x) => x?.slice(0, 7) !== d.slice(0, 7))) return null
    return date(d, { month: 'short' }).replace('.', '')
  }

  return (
    <section className="bg-surface border border-border rounded-xl p-4">
      <header className="flex flex-wrap items-center gap-2 mb-3">
        <CalendarDays size={16} className="ic-storage" />
        <h2 className="text-text-primary text-sm font-medium">{t('title')}</h2>
        <InfoHint text={t('hint')} guide="backups" />
        <span className="ml-auto text-xs text-text-muted">{t('total', { n: total })}</span>
      </header>
      <div ref={box} className="overflow-x-auto pb-1">
        <div className="grid gap-[3px] min-w-[46rem] p-0.5" style={{ gridTemplateColumns: `auto repeat(${weeks.length}, minmax(0, 1fr))`, gridTemplateRows: 'auto repeat(7, auto)', gridAutoFlow: 'column' }}>
          <span />
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className="pr-2 text-[11px] leading-none text-text-muted capitalize self-center">
              {i % 2 === 0 && i < 6 ? date(`2024-01-0${i + 1}`, { weekday: 'short' }) : ''}
            </span>
          ))}
          {weeks.map((week, i) => [
            <span key={`m${i}`} className="relative h-4 text-[11px] leading-none text-text-muted capitalize"><span className="absolute left-0 top-0 whitespace-nowrap">{month(i)}</span></span>,
            ...week.map((d, j) => {
              if (!d) return <span key={`${i}-${j}`} />
              const e = days[d]
              const label = `${date(d, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })} — ${e?.copies ? t('tip', { n: e.copies, machines: e.machines, size: formatBytes(e.size) }) : t('none')}${e?.failed ? ` · ${t('failed', { n: e.failed })}` : ''}`
              return (
                <button key={d} type="button" title={label} aria-label={label} aria-pressed={picked === d} onClick={() => onPick(picked === d ? null : d)}
                  className={`aspect-square w-full rounded-[3px] transition-shadow hover:ring-1 hover:ring-text-primary focus-visible:ring-2 focus-visible:ring-text-primary focus-visible:outline-none ${FILL[levelOf(e?.copies ?? 0, most)]} ${picked === d ? 'ring-2 ring-text-primary' : e?.failed ? 'ring-1 ring-bad' : d === today ? 'ring-1 ring-text-muted' : ''}`} />
              )
            }),
          ])}
        </div>
      </div>
      <footer className="mt-2 flex flex-wrap items-center justify-end gap-x-4 gap-y-1 text-[11px] text-text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-hover/[0.06] ring-1 ring-bad" />{t('failedDay')}</span>
        <span className="flex items-center gap-1">{t('less')}{FILL.map((c) => <span key={c} className={`h-2.5 w-2.5 rounded-[3px] ${c}`} />)}{t('more')}</span>
      </footer>
    </section>
  )
}
