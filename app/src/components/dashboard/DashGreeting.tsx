'use client'

// A greeting above the Dashboard — "Good evening, Alex" and one line on how things are. Shown by the Graphite
// theme only (themes.css: .dash-greeting); the other themes go straight to the data.
import { useSession } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import type { CmdAlertsSnapshot } from '@/lib/alertRules'
import { useNow } from '@/lib/useNow'

const part = (h: number) => (h < 5 ? 'night' : h < 12 ? 'morning' : h < 18 ? 'day' : 'evening')

export default function DashGreeting() {
  const t = useTranslations('dashboard.greeting')
  const { data } = useSession()
  const now = useNow()
  const amAlerts = useAggEntry<{ alerts: { status: { state: string } }[] }>('normal.alertsFull').data
  const cmd = useAggEntry<CmdAlertsSnapshot>('normal.cmdAlerts').data
  const firing = (amAlerts?.alerts ?? []).filter(a => a.status.state === 'active').length + (cmd?.rules ?? []).filter(r => r.state === 'firing').length
  const name = (data?.user?.name ?? '').split(' ')[0]
  return (
    <div className="dash-greeting">
      <h1 className="text-text-primary">{t(part(new Date(now).getHours()), { name })}</h1>
      <p className="text-body text-text-muted mt-1">{firing ? t('alerts', { n: firing }) : t('calm')}</p>
    </div>
  )
}
