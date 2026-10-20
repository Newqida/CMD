import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { EVENTS_TABS } from '@/lib/navigation'
import MetricsView from './MetricsView'

export const dynamic = 'force-dynamic'

export default async function MetricsPage() {
  const t = await getTranslations('pages')
  const tn = await getTranslations('nav')
  const session = await getServerSession(authOptions)
  return (
    <div className="space-y-6">
      <PageHeading flush english={t('metrics')} hint={t('hint.metrics')} guide="events" />
      <PageTabs tabs={EVENTS_TABS.map(x => ({ href: x.href, label: tn(x.key) }))} />
      <MetricsView isAdmin={session?.user?.role === 'admin'} />
    </div>
  )
}
