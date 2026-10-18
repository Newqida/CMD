import { getServerSession } from 'next-auth/next'
import { NextResponse } from 'next/server'
import { authOptions } from '@/lib/auth'
import { processStream } from '@/lib/processStream'

export const dynamic = 'force-dynamic'

export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  if (session.user.role !== 'admin') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
  }

  // a backup is short and safe to finish: it keeps running if the browser goes away
  return processStream('/app/scripts/backup.sh', [], { timeoutMs: 120_000, killOnDisconnect: false })
}
