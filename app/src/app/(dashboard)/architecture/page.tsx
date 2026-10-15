import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import ArchitectureView from './ArchitectureView'

export const dynamic = 'force-dynamic'

// /architecture — live diagram of the request path (browser → Cloudflare → nginx → service) with hop status.

export default async function ArchitecturePage() {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('architecture')} kanji="設計" />
      <ArchitectureView />
    </>
  )
}
