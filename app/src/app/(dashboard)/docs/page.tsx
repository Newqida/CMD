import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import PageTabs from '@/components/layout/PageTabs'
import DocsBrowser from './DocsBrowser'

export const dynamic = 'force-dynamic'

export default async function DocsPage() {
  const tn = await getTranslations('nav')
  const t = await getTranslations('pages')
  const tu = await getTranslations('ui')
  return (
    <div className="space-y-4">
      <PageHeading flush english={tn('docs')} hint={t('hint.docs')} guide="knowledge" />
      <PageTabs tabs={[{ href: '/wiki', label: tn('wiki') }, { href: '/wiki/guide', label: tu('wiki.guide') }, { href: '/docs', label: tn('docs') }]} />
      <DocsBrowser />
    </div>
  )
}
