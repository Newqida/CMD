import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import RegistryView from './RegistryView'
import Link from 'next/link'
import { accessOf, canControlSite } from '@/lib/access'
import { listSites } from '@/lib/sites'

export const dynamic = 'force-dynamic'

// /inventory — the equipment registry (docs/INVENTORY-PLAN.md): locations, racks, devices, cables, discovery.
export default async function InventoryPage() {
  const t = await getTranslations('pages')
  const user = (await getServerSession(authOptions))?.user
  const role = user?.role ?? 'viewer'
  // what stands on the network with no agent on it is added on the site's page: the way there is from here, because
  // this is where a missing box is noticed
  const access = role === 'admin' && user?.id ? await accessOf(user.id) : null
  const sites = access ? (await listSites()).filter((s) => canControlSite(access, s.id)) : []
  const tSrc = await getTranslations('sources')
  return (
    <>
      <PageHeading english={t('inventory')} hint={t('hint.inventory')} guide="inventory" kanji="設備" />
      {sites.length > 0 && (
        <p className="text-xs text-text-muted -mt-2 mb-4">
          {tSrc('inventoryLink')}{' '}
          {sites.map((s, i) => <span key={s.id}>{i > 0 && ', '}<Link href={`/sites/${s.id}#sources`} className="text-accent hover:underline">{s.name}</Link></span>)}
        </p>
      )}
      <RegistryView role={role} />
    </>
  )
}
