import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import TemplateGallery from './TemplateGallery'

export const dynamic = 'force-dynamic'

// /inventory/templates — every device template drawn front and rear, grouped by maker, to check the catalog by eye.
export default async function TemplatesPage() {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('templates')} hint={t('hint.templates')} guide="inventory" kanji="型録" />
      <TemplateGallery />
    </>
  )
}
