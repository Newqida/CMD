import PageHeading from '@/components/layout/PageHeading'
import { getTranslations } from 'next-intl/server'
import BackupsView from './BackupsView'
import SnapshotStatusPill from '@/components/dashboard/SnapshotStatusPill'
import BackupStatusPill from '@/components/dashboard/BackupStatusPill'
import { getStorageBackups } from '@/lib/proxmox'
import { loadInventory } from '@/lib/inventory'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'

export const dynamic = 'force-dynamic'

const PG_BACKUP_DIR = '/backups'
const VZDUMP_STORAGE = 'Backups'

export interface UnifiedBackup {
  kind:   'vzdump' | 'pg-dump'
  name:   string
  volid?: string
  vmid?:  number
  format?: string
  size:   number
  ctime:  number
  protected?: boolean
}

export default async function BackupsPage() {
  const t = await getTranslations('pages')
  const node = process.env.PROXMOX_NODE ?? loadInventory().host.name
  const [vz, pg] = await Promise.all([
    getStorageBackups(node, VZDUMP_STORAGE),
    Promise.resolve(listPgDumps()),
  ])
  const backups: UnifiedBackup[] = [
    ...vz.map(v => ({
      kind: 'vzdump' as const,
      name: v.volid.replace(/^[^:]+:backup\//, ''),
      volid: v.volid,
      vmid: v.vmid,
      format: v.format,
      size: v.size,
      ctime: v.ctime,
      protected: v.protected,
    })),
    ...pg.map(p => ({
      kind: 'pg-dump' as const,
      name: p.name,
      size: p.sizeBytes,
      ctime: Math.floor(p.mtimeMs / 1000),
    })),
  ].sort((a, b) => b.ctime - a.ctime)

  const vzCount = vz.length
  const pgCount = pg.length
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
      <BackupsView initialBackups={backups} vzdumpStorage={VZDUMP_STORAGE} />
    </div>
  )
}

interface PgDumpFile { name: string; sizeBytes: number; mtimeMs: number }
function listPgDumps(): PgDumpFile[] {
  try {
    return readdirSync(PG_BACKUP_DIR)
      .filter(f => f.startsWith('command_center-') && f.endsWith('.sql.gz'))
      .map(name => {
        const st = statSync(join(PG_BACKUP_DIR, name))
        return { name, sizeBytes: st.size, mtimeMs: st.mtimeMs }
      })
  } catch {
    return []
  }
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'kB', 'MB', 'GB', 'TB']
  const i = Math.floor(Math.log(bytes) / Math.log(k))
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`
}
