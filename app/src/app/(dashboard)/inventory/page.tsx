import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import InventoryView from './InventoryView'

export const dynamic = 'force-dynamic'

// /inventory — host snapshot viewer (see
// the script on the host, /api/sync/snapshot). Client-side fetch
// because the data changes once an hour — SSR brings nothing.

export default async function InventoryPage() {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('inventory')} hint={t('hint.inventory')} kanji="設備" />
      <InventoryView />
    </>
  )
}
