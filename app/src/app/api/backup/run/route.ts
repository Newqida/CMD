import { requireRole } from '@/lib/auth'
import { processStream } from '@/lib/processStream'

export const dynamic = 'force-dynamic'

export async function POST() {
  const { error } = await requireRole('admin')
  if (error) return error

  // a backup is short and safe to finish: it keeps running if the browser goes away
  return processStream('/app/scripts/backup.sh', [], { timeoutMs: 120_000, killOnDisconnect: false })
}
