import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import { getTranslations } from 'next-intl/server'
import LogsView from './LogsView'
import { EVENTS_TABS } from '@/lib/navigation'

export const dynamic = 'force-dynamic'

// Container list — matches the ALLOWED_CONTAINERS env of cc-terminal.
// Change the env → change this list.
const CONTAINERS = [
  { name: 'cc-app',      label: 'Next.js app',      role: 'app' },
  { name: 'cc-postgres', label: 'PostgreSQL 16',    role: 'db'  },
  { name: 'cc-nginx',    label: 'Nginx (reverse proxy)', role: 'proxy' },
  { name: 'cc-terminal', label: 'WS terminal bridge',    role: 'ws'   },
]

export default async function LogsPage() {
  const t = await getTranslations('pages')
  const tn = await getTranslations('nav')
  return (
    <div className="space-y-6">
      <PageHeading flush english={t('logs')} hint={t('hint.logs')} guide="events" kanji="記錄" />
      <PageTabs tabs={EVENTS_TABS.map(x => ({ href: x.href, label: tn(x.key) }))} />
      <LogsView containers={CONTAINERS} />
    </div>
  )
}
