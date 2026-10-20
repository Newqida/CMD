import PageHeading from '@/components/layout/PageHeading'
import { getServerSession } from 'next-auth'
import { getTranslations } from 'next-intl/server'
import { authOptions, hasRole } from '@/lib/auth'
import SiteEditor from '@/components/site/editor/SiteEditor'
import SiteView from './SiteView'

export const dynamic = 'force-dynamic'

// /site — Site: what CMD found on this installation, what is missing and how to add it;
// below — the site description editor (admin only).
export default async function SitePage() {
  const t = await getTranslations('pages')
  const role = (await getServerSession(authOptions))?.user?.role
  return (
    <>
      <PageHeading english={t('site')} hint={t('hint.site')} guide="site" kanji="拠点" />
      <div className="space-y-4">
        <SiteView />
        {role && hasRole(role, 'admin') && <SiteEditor />}
      </div>
    </>
  )
}
