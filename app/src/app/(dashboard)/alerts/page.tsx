import { getActiveAlerts, getRules, getSilences } from '@/lib/alertmanager'
import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import { getTranslations } from 'next-intl/server'
import AlertsView from './AlertsView'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { EVENTS_TABS } from '@/lib/navigation'

export const dynamic = 'force-dynamic'

export default async function AlertsPage() {
  const t = await getTranslations('pages')
  const tn = await getTranslations('nav')
  const session = await getServerSession(authOptions)
  const canEdit = session?.user?.role === 'admin' || session?.user?.role === 'editor'
  const [alerts, groups, allSilences] = await Promise.all([
    getActiveAlerts(),
    getRules(),
    getSilences(),
  ])
  const silences = allSilences.filter(s => s.status.state !== 'expired')

  const totalRules = groups.reduce((n, g) => n + g.rules.length, 0)
  const firingCount = alerts.filter(a => a.status.state === 'active').length
  const suppressedCount = alerts.filter(a => a.status.state === 'suppressed').length
  const activeSilences = silences.filter(s => s.status.state === 'active').length

  const meta = (
    <span>
      {totalRules} rules · <span className="text-red-400">{firingCount} firing</span> · {suppressedCount} suppressed · {activeSilences} silences
    </span>
  )

  return (
    <div className="space-y-6">
      <PageHeading english={t('alerts')} hint={t('hint.alerts')} kanji="警報" meta={meta} />
      <PageTabs tabs={EVENTS_TABS.map(x => ({ href: x.href, label: tn(x.key) }))} />
      <AlertsView canEdit={canEdit} initialAlerts={alerts} initialGroups={groups} initialSilences={silences} />
    </div>
  )
}
