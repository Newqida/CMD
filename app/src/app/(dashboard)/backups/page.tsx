import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import BackupsView from './BackupsView'
import SnapshotStatusPill from '@/components/dashboard/SnapshotStatusPill'

export const dynamic = 'force-dynamic'

// What the page shows depends on the reader's time zone (which day a copy belongs to), so it is fetched by the browser.
export default async function BackupsPage(props: { searchParams: Promise<{ vmid?: string }> }) {
  const vmid = Number((await props.searchParams).vmid)
  const t = await getTranslations('pages')
  return (
    <div className="space-y-6">
      <PageHeading flush english={t('backups')} hint={t('hint.backups')} guide="backups" />
      <BackupsView focus={Number.isInteger(vmid) && vmid > 0 ? vmid : null} />
      {/* freshness of the host snapshot (moved here from the Dashboard) */}
      <SnapshotStatusPill />
    </div>
  )
}
