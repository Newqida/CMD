import { get } from '@/lib/collect/store'
import type { AlertsFull } from '@/lib/collect/collectors/normal'
import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import { getTranslations } from 'next-intl/server'
import AlertsSummary from './AlertsSummary'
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
  // first paint from the normal.alertsFull collector (the view keeps it live through the store)
  const full = get<AlertsFull>('normal.alertsFull')?.data
  const alerts = Array.isArray(full?.alerts) ? full.alerts : []
  const groups = Array.isArray(full?.groups) ? full.groups : []
  const silences = Array.isArray(full?.silences) ? full.silences : []

  return (
    <div className="space-y-6">
      <PageHeading flush english={t('alerts')} kanji="警報" meta={<AlertsSummary />} />
      <PageTabs tabs={EVENTS_TABS.map(x => ({ href: x.href, label: tn(x.key) }))} />
      <AlertsView canEdit={canEdit} initialAlerts={alerts} initialGroups={groups} initialSilences={silences} />
    </div>
  )
}
