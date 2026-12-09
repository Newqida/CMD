import { getTranslations } from 'next-intl/server'
import { hasCredentials } from '@/lib/proxmox'
import { listServerSites } from '@/lib/agentServers'
import { loadInventory } from '@/lib/inventory'
import ServerMap from './map/ServerMap'
import { defaultSite } from '@/lib/sites'

export const dynamic = 'force-dynamic'

// The first screen is the map: the sites this CMD looks after, the locations inside them and the machines in
// those locations. Opening a machine opens its own dashboard — for a server that reports through an agent,
// its server page; for the machine CMD itself runs on, /platform, which is the dashboard as it always was.
export default async function Home() {
  const [sites, site, t] = await Promise.all([listServerSites(), defaultSite(), getTranslations('servers')])
  const inv = loadInventory()
  const platform = hasCredentials()
    ? {
        siteId: site?.id ?? null,
        siteName: site?.name ?? null,
        // what the host is called in site.json; a plain word for it when nothing is set
        name: inv.host.displayName?.trim() || inv.host.name?.trim() || t('thisMachine'),
        href: '/platform',
      }
    : null
  return <ServerMap initial={sites} platform={platform} />
}
