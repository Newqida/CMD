import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import BackupsView from './BackupsView'
import SnapshotStatusPill from '@/components/dashboard/SnapshotStatusPill'
import { get } from '@/lib/collect/store'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'

export const dynamic = 'force-dynamic'

export default async function BackupsPage(props: { searchParams: Promise<{ vmid?: string }> }) {
  const vmid = Number((await props.searchParams).vmid)
  const t = await getTranslations('pages')
  // the normal.backups collector (all Proxmox storages with backups + database dumps) — the same list
  // the view then keeps live through the store
  const entry = get<UnifiedBackup[]>('normal.backups')
  const backups = Array.isArray(entry?.data) ? entry.data : []
  return (
    <div className="space-y-6">
      <PageHeading flush english={t('backups')} hint={t('hint.backups')} guide="backups" />
      <BackupsView initialBackups={backups} focus={Number.isInteger(vmid) && vmid > 0 ? vmid : null} />
      {/* freshness of the host snapshot (moved here from the Dashboard) */}
      <SnapshotStatusPill />
    </div>
  )
}
