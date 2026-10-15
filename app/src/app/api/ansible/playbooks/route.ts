import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { listPlaybooks } from '@/lib/ansible'

// GET /api/ansible/playbooks — admin-only. Список playbooks с header-парсингом.
const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (session?.user?.name !== ADMIN_USERNAME) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  const playbooks = await listPlaybooks()
  return NextResponse.json({ playbooks })
}
