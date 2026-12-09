import TerminalPane from './TerminalPane'
import HostsManager from '@/components/terminal/HostsManager'
import { listHosts } from '@/lib/terminal/hosts'
import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { notFound } from 'next/navigation'
import { moduleOn } from '@/lib/inventory'

export const dynamic = 'force-dynamic'

// Machine list — .env plus those added in the UI (lib/terminal/hosts.ts). The bridge checks every machine against its own list anyway.
export default async function TerminalPage() {
  // the site switched this module off: the feature is gone, not merely hidden from the menu
  if (!moduleOn('terminal')) notFound()

  const t = await getTranslations('pages')
  const tu = await getTranslations('ui')
  const hosts = (await listHosts()).map(h => ({ alias: h.alias, label: h.alias, ip: h.host }))
  const role = (await getServerSession(authOptions))?.user?.role
  return (
    <div className="h-full flex flex-col gap-3">
      <PageHeading english={t('terminal')} kanji="端末" hint={tu('termNote')} guide="tools" />

      <TerminalPane hosts={hosts} />
      {role && hasRole(role, 'admin') && <HostsManager />}
    </div>
  )
}
