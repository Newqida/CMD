'use client'

// Календарь бэкапов за последние 12 недель: клетка — день. Зелёная — были и дампы базы CMD, и бэкапы гостей;
// жёлтая — только что-то одно; пустая — ни одного. При наведении — что именно было в этот день.
import { useTranslations } from 'next-intl'
import { CalendarDays } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { UnifiedBackup } from './page'

const WEEKS = 12
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`

export default function BackupCalendar({ backups }: { backups: UnifiedBackup[] }) {
  const t = useTranslations('backup.calendar')
  const byDay = new Map<string, { pg: number; vz: number; guests: Set<number> }>()
  for (const b of backups) {
    const k = dayKey(new Date(b.ctime * 1000))
    const e = byDay.get(k) ?? { pg: 0, vz: 0, guests: new Set<number>() }
    if (b.kind === 'pg-dump') e.pg++
    else { e.vz++; if (b.vmid) e.guests.add(b.vmid) }
    byDay.set(k, e)
  }
  // начинаем с понедельника недели, отстоящей на WEEKS-1 назад
  const today = new Date(); today.setHours(0, 0, 0, 0)
  const start = new Date(today); start.setDate(start.getDate() - ((start.getDay() + 6) % 7) - (WEEKS - 1) * 7)
  const weeks = Array.from({ length: WEEKS }, (_, w) => Array.from({ length: 7 }, (_, d) => {
    const day = new Date(start); day.setDate(start.getDate() + w * 7 + d); return day
  }))
  const tone = (e?: { pg: number; vz: number }) => !e ? 'bg-background border-border' : e.pg && e.vz ? 'bg-accent/70 border-accent' : 'bg-yellow-400/50 border-yellow-400/70'

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <CalendarDays size={16} className="ic-storage" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <InfoHint text={t('hint')} />
        <span className="ml-auto flex items-center gap-3 text-[0.6875rem] text-text-muted">
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border bg-accent/70 border-accent" />{t('both')}</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border bg-yellow-400/50 border-yellow-400/70" />{t('one')}</span>
          <span className="flex items-center gap-1"><span className="h-2.5 w-2.5 rounded-sm border bg-background border-border" />{t('none')}</span>
        </span>
      </div>
      <div className="flex gap-[3px] overflow-x-auto">
        {weeks.map((w, wi) => (
          <div key={wi} className="flex flex-col gap-[3px]">
            {w.map(day => {
              const e = byDay.get(dayKey(day))
              const future = day > today
              const label = `${day.toLocaleDateString()} — ${e ? t('tip', { pg: e.pg, vz: e.vz, guests: Array.from(e.guests).sort((a, b) => a - b).join(', ') || '—' }) : t('none')}`
              return <span key={day.getTime()} title={future ? undefined : label} className={`h-3.5 w-3.5 rounded-sm border ${future ? 'opacity-0' : tone(e)} ${day.getTime() === today.getTime() ? 'ring-1 ring-text-muted' : ''}`} />
            })}
          </div>
        ))}
      </div>
    </div>
  )
}
