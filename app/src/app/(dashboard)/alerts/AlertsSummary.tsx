'use client'

// The line at the top of Events: CMD's own rules together with those of a Prometheus, where there is one. Live, like the
// lists under it: a rule just added is counted at once.
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import type { AlertsFull } from '@/lib/collect/collectors/normal'
import type { CmdAlertsSnapshot } from '@/lib/alertRules'

export default function AlertsSummary() {
  const t = useTranslations('alerts')
  const full = useAggEntry<Partial<AlertsFull>>('normal.alertsFull').data
  const own = useAggEntry<Partial<CmdAlertsSnapshot>>('normal.cmdAlerts').data
  const alerts = full?.alerts ?? []
  const firing = alerts.filter((a) => a.status.state === 'active').length + (own?.firing ?? 0)
  const suppressed = alerts.filter((a) => a.status.state === 'suppressed').length
  const silences = (full?.silences ?? []).filter((s) => s.status.state === 'active').length
  return (
    <span>
      {t('sum.rules', { n: (full?.groups ?? []).reduce((n, g) => n + g.rules.length, 0) + (own?.total ?? 0) })}
      {' · '}<span className={firing ? 'text-red-400' : ''}>{t('sum.firing', { n: firing })}</span>
      {suppressed > 0 && <> · {t('sum.suppressed', { n: suppressed })}</>}
      {silences > 0 && <> · {t('sum.silences', { n: silences })}</>}
    </span>
  )
}
