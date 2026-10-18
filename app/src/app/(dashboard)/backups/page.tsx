import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import BackupsView from './BackupsView'
import SnapshotStatusPill from '@/components/dashboard/SnapshotStatusPill'
import BackupStatusPill from '@/components/dashboard/BackupStatusPill'
import { get } from '@/lib/collect/store'
import type { UnifiedBackup } from '@/lib/collect/collectors/normal'

export const dynamic = 'force-dynamic'

export default async function BackupsPage() {
  const t = await getTranslations('pages')
  // the normal.backups collector (all Proxmox storages with backups + database dumps) — the same list
  // the view then keeps live through the store
  const entry = get<UnifiedBackup[]>('normal.backups')
  const backups = Array.isArray(entry?.data) ? entry.data : []
  const vzCount = backups.filter(b => b.kind === 'vzdump').length
  const pgCount = backups.filter(b => b.kind === 'pg-dump').length
  const totalSize = backups.reduce((n, b) => n + b.size, 0)

  const meta = (
    <span>
      {vzCount} vzdump · {pgCount} pg_dump · {formatBytes(totalSize)}
    </span>
  )

  return (
    <div className="space-y-6">
      <PageHeading english={t('backups')} hint={t('hint.backups')} kanji="控えめ" meta={meta} />
      {/* freshness of the last vzdump / pg_dump and of the host snapshot (moved here from the Dashboard) */}
      <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        <BackupStatusPill />
        <SnapshotStatusPill />
      </div>
      <BackupsView initialBackups={backups} />
    </div>
  )
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'kB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}
