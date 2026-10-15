import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { getServerSession } from 'next-auth/next'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const BACKUP_DIR = '/backups'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const files = readdirSync(BACKUP_DIR)
      .filter((f) => f.startsWith('command_center-') && f.endsWith('.sql.gz'))
      .map((name) => {
        const st = statSync(join(BACKUP_DIR, name))
        return {
          name,
          sizeBytes: st.size,
          mtime: st.mtime.toISOString(),
        }
      })
      .sort((a, b) => b.mtime.localeCompare(a.mtime))
    return NextResponse.json({ backups: files, dir: BACKUP_DIR })
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return NextResponse.json({ backups: [], dir: BACKUP_DIR, error: msg }, { status: 500 })
  }
}
