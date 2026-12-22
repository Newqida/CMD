import { getLocale, getTranslations } from 'next-intl/server'
import PageHeading from '@/components/layout/PageHeading'
import PageTabs from '@/components/layout/PageTabs'
import GuideView from './GuideView'
import ru from '@/content/guide/ru'
import en from '@/content/guide/en'
import pl from '@/content/guide/pl'
import { hintsSection } from '@/content/guide/hints'
import type { GuideNode } from '@/content/guide/types'
import { agentHubUrl } from '@/lib/hubUrl'

// /wiki/guide — the built-in guide to CMD in the interface language; the explanations of figures and pages are a section of it (content/guide/hints.ts).
const GUIDES = { ru, en, pl }
/** commands in the text name this hub, so that they can be copied as they are */
const named = (nodes: GuideNode[], hub: string): GuideNode[] =>
  nodes.map((n) => ({ ...n, md: n.md.replaceAll('{hub}', hub), ...(n.children ? { children: named(n.children, hub) } : {}) }))

export default async function GuidePage() {
  const locale = await getLocale()
  const t = await getTranslations('pages')
  const tn = await getTranslations('nav')
  const tu = await getTranslations('ui')
  const all = await getTranslations()
  const basics = hintsSection((k) => all(k as never), (k) => all.has(k as never))
  const text = GUIDES[locale as keyof typeof GUIDES] ?? en
  return (
    <div className="space-y-4">
      <PageHeading flush english={tu('wiki.guide')} />
      <PageTabs tabs={[{ href: '/wiki', label: tn('wiki') }, { href: '/wiki/guide', label: tu('wiki.guide') }, { href: '/docs', label: tn('docs') }]} />
      <GuideView nodes={named([...text.slice(0, 1), basics, ...text.slice(1)], agentHubUrl() || 'http://<hub>:48000')} treeLabel={t('wiki')} />
    </div>
  )
}
