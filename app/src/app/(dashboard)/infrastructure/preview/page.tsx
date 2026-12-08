import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import PreviewView from './PreviewView'

export const dynamic = 'force-dynamic'

// /infrastructure/preview — every device template drawn the way Infrastructure draws it, with a sample state
// (bays full, one rebuilding, one failed, some links down), so a model can be checked before it is installed.
export default async function InfraPreviewPage() {
  const t = await getTranslations('infrastructure.hw')
  return (
    <>
      <PageHeading english={t('previewTitle')} kanji="見本" />
      <PreviewView />
    </>
  )
}
