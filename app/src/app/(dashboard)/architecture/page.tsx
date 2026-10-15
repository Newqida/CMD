import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import ArchitectureView from './ArchitectureView'

export const dynamic = 'force-dynamic'

// /architecture — живая схема пути запроса (браузер → Cloudflare → nginx → сервис) со статусами звеньев.

export default async function ArchitecturePage() {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('architecture')} kanji="設計" />
      <ArchitectureView />
    </>
  )
}
