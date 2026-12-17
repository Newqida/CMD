import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import { SetupNav } from './SetupParts'

// /site and /site/<step> — Setup in steps: the menu of steps on the left, the chosen page on the right.
export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const t = await getTranslations('pages')
  return (
    <>
      <PageHeading english={t('site')} hint={t('hint.site')} guide="setup" kanji="拠点" />
      <div className="grid grid-cols-1 lg:grid-cols-[230px_1fr] gap-4">
        <aside className="min-w-0">
          <SetupNav />
        </aside>
        <div className="min-w-0">{children}</div>
      </div>
    </>
  )
}
