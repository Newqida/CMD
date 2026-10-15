import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import InventoryView from './InventoryView'

export const dynamic = 'force-dynamic'

// /inventory — просмотр host snapshot от collect-full-info-v3.sh (см.
// скрипт на хосте, /api/sync/snapshot). Client-side fetch
// потому что данные обновляются раз в час — SSR не даст выгоды.

export default async function InventoryPage() {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('inventory')} hint={t('hint.inventory')} kanji="設備" />
      <InventoryView />
    </>
  )
}
