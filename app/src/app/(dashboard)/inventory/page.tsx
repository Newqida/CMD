import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import RegistryView from './RegistryView'

export const dynamic = 'force-dynamic'

// /inventory — the equipment registry (docs/INVENTORY-PLAN.md): locations, racks, devices, cables, discovery.
export default async function InventoryPage() {
  const t = await getTranslations('pages')
  const role = (await getServerSession(authOptions))?.user?.role ?? 'viewer'
  return (
    <>
      <PageHeading english={t('inventory')} hint={t('hint.inventory')} guide="inventory" kanji="設備" />
      <RegistryView role={role} />
    </>
  )
}
