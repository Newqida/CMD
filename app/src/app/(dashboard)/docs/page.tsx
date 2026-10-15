import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import PageTabs from '@/components/layout/PageTabs'
import DocsBrowser from './DocsBrowser'

export const dynamic = 'force-dynamic'

export default async function DocsPage() {
  const tn = await getTranslations('nav')
  const t = await getTranslations('pages')
  return (
    <div className="space-y-4">
      <PageHeading english={tn('docs')} hint={t('hint.docs')} />
      <PageTabs tabs={[{ href: '/wiki', label: tn('wiki') }, { href: '/docs', label: tn('docs') }]} />
      <DocsBrowser />
    </div>
  )
}
