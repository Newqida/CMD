import { notFound, redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { getTranslations } from 'next-intl/server'
import { authOptions } from '@/lib/auth'
import { accessOf, canControlSite, canSeeSite } from '@/lib/access'
import { listSites } from '@/lib/sites'
import { listServerSites } from '@/lib/agentServers'
import { sitePlatform } from '@/lib/proxmoxSite'
import SiteGuests from './SiteGuests'
import SitePower from './SitePower'
import SiteSources from './SiteSources'
import SitesSection from './SitesSection'
import { listClients } from '@/lib/clients'
import { listConnections } from '@/lib/connections'
import ServerMap from '../../map/ServerMap'

// One site's own page: what reports from it, and the machines of its own platform when it has one.
//
// The installation's own dashboard (/platform) stays what it was — it is built on the collectors that run
// here. A second site is read through its connection, read-only (lib/proxmoxSite.ts says why).
export const dynamic = 'force-dynamic'

export default async function SitePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id)
  if (!Number.isSafeInteger(id) || id <= 0) notFound()

  const session = await getServerSession(authOptions)
  if (!session?.user) redirect('/login')
  const access = await accessOf(session.user.id ?? '')
  // a site somebody may not see must not even confirm that it exists
  if (!canSeeSite(access, id)) notFound()

  const [sites, t] = await Promise.all([listSites(), getTranslations('servers')])
  const site = sites.find((s) => s.id === id)
  if (!site) notFound()

  const admin = session.user.role === 'admin' && canControlSite(access, id)
  const [serverSites, platform, connections, clients] = await Promise.all([
    listServerSites((siteId) => siteId === id),
    sitePlatform(id),
    admin ? listConnections() : [],
    // a client spans sites, so only an admin with no limits of their own is shown who the sites belong to
    admin && access.unrestricted ? listClients() : [],
  ])

  return (
    <div className="space-y-4">
      <header className="flex items-baseline gap-2 flex-wrap">
        <h1 className="text-lg font-medium text-text-primary">{site.name}</h1>
        {site.clientName && <span className="text-sm text-text-muted">{site.clientName}</span>}
        <span className="text-xs text-text-muted font-mono">{site.slug}</span>
      </header>

      {serverSites.length > 0 ? <ServerMap initial={serverSites} /> : (
        <p className="bg-surface border border-border rounded-xl p-6 text-center text-sm text-text-muted">
          {t('none')}
        </p>
      )}

      {admin && <SiteSources siteId={site.id} />}

      {platform && <SiteGuests platform={platform} />}

      {/* power is offered only where a granted collector reported a BMC; the component draws nothing
          otherwise, so a site nobody may stop does not grow an empty box */}
      <SitePower siteId={site.id} siteName={site.name} />

      {/* what is set once: the name, a Prometheus of its own, more sites */}
      {admin && (
        <SitesSection initialSites={sites.filter((s) => canSeeSite(access, s.id))} initialConnections={connections.filter((c) => canSeeSite(access, c.siteId))}
          initialClients={clients} canAddSite={access.unrestricted} />
      )}
    </div>
  )
}
