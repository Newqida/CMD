import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { NextResponse } from 'next/server'
import { getStorageBackups } from '@/lib/proxmox'
import { loadInventory } from '@/lib/inventory'

// GET /api/backups — объединённый список:
//   • vzdump (Proxmox storage=Backups, tar.zst per CT/VM, daily 21:00)
//   • pg_dump (systemd timer 22:00, локальный bind mount /backups)
//
// Обе группы можно посмотреть в отдельном UI (retention, size, age).
// Public read (matches /api/prometheus pattern) — данные о бэкапах не секрет,
// доступ к самим файлам ещё требует восстановления через Proxmox UI или SSH.

export const dynamic = 'force-dynamic'
export const revalidate = 30

const PG_BACKUP_DIR = '/backups'
const VZDUMP_STORAGE = 'Backups'

export interface UnifiedBackup {
  kind:   'vzdump' | 'pg-dump'
  name:   string      // basename для UI
  volid?: string      // Proxmox volid (для restore через UI)
  vmid?:  number
  format?: string
  size:   number      // bytes
  ctime:  number      // Unix seconds
  protected?: boolean
}

export async function GET() {
  const node = process.env.PROXMOX_NODE ?? loadInventory().host.name
  const [vz, pg] = await Promise.all([
    getStorageBackups(node, VZDUMP_STORAGE),
    listPgDumps(),
  ])
  const backups: UnifiedBackup[] = [
    ...vz.map(v => ({
      kind:   'vzdump' as const,
      name:   v.volid.replace(/^[^:]+:backup\//, ''),
      volid:  v.volid,
      vmid:   v.vmid,
      format: v.format,
      size:   v.size,
      ctime:  v.ctime,
      protected: v.protected,
    })),
    ...pg.map(p => ({
      kind:  'pg-dump' as const,
      name:  p.name,
      size:  p.sizeBytes,
      ctime: Math.floor(p.mtimeMs / 1000),
    })),
  ].sort((a, b) => b.ctime - a.ctime)

  return NextResponse.json({ backups, node, vzdumpStorage: VZDUMP_STORAGE })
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
