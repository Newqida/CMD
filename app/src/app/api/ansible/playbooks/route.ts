import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { listPlaybooks } from '@/lib/ansible'
import { moduleOff } from '@/lib/moduleGuard'

// GET /api/ansible/playbooks — admin-only. Playbook list with parsed headers.

export const dynamic = 'force-dynamic'

export async function GET() {
  const off = moduleOff('scripts')
  if (off) return off
  const session = await getServerSession(authOptions)
  if (session?.user?.role !== 'admin') {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  const playbooks = await listPlaybooks()
  return NextResponse.json({ playbooks })
}
