import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import { getTranslations } from 'next-intl/server'
import LogsView from './LogsView'
import { EVENTS_TABS } from '@/lib/navigation'

export const dynamic = 'force-dynamic'

// What there is to read, which depends on how CMD was installed: containers through the Docker API, or
// the journal of systemd services. Both reach the same stream behind /ws/logs, and the terminal service
// checks the name against its own allow-list either way — this list only decides what is offered.
const CONTAINERS = [
  { name: 'cc-app',      label: 'Next.js app',      role: 'app' },
  { name: 'cc-postgres', label: 'PostgreSQL 16',    role: 'db'  },
  { name: 'cc-nginx',    label: 'Nginx (reverse proxy)', role: 'proxy' },
  { name: 'cc-terminal', label: 'WS terminal bridge',    role: 'ws'   },
]

const UNITS = [
  { name: 'cmd-app',      label: 'Next.js app',          role: 'app'   },
  { name: 'postgresql',   label: 'PostgreSQL',           role: 'db'    },
  { name: 'nginx',        label: 'Nginx (reverse proxy)', role: 'proxy' },
  { name: 'cmd-terminal', label: 'WS terminal bridge',   role: 'ws'    },
  { name: 'cmd-runner',   label: 'Script and Ansible runner', role: 'runner' },
  { name: 'cmd-victoria', label: 'Metrics storage',      role: 'metrics' },
]

const sources = () => (process.env.CMD_RUNTIME === 'native' ? UNITS : CONTAINERS)

export default async function LogsPage() {
  const t = await getTranslations('pages')
  const tn = await getTranslations('nav')
  return (
    <div className="space-y-6">
      <PageHeading flush english={t('logs')} hint={t('hint.logs')} guide="events" kanji="記錄" />
      <PageTabs tabs={EVENTS_TABS.map(x => ({ href: x.href, label: tn(x.key) }))} />
      <LogsView containers={sources()} />
    </div>
  )
}
