import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import TemplateEditor from './TemplateEditor'

export const dynamic = 'force-dynamic'

// /inventory/templates/<id>/edit — the template editor: place the ports of a model over its reference picture.
export default async function TemplateEditPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const t = await getTranslations('pages')
  const role = (await getServerSession(authOptions))?.user?.role ?? 'viewer'
  return (
    <>
      <PageHeading english={t('templateEditor')} hint={t('hint.templateEditor')} guide="inventory" kanji="編集" />
      <TemplateEditor id={id} canSave={role === 'admin'} />
    </>
  )
}
