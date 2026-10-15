import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { setDemoMode, isDemoMode } from '@/lib/appSettings'

// Admin-only. Проверяем session.user.name === ADMIN_USERNAME. Позже (когда
// добавим user management) станет проверкой role='admin'.
// POST body: { "enabled": boolean }

export const dynamic = 'force-dynamic'

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) return { session: null, err: 'unauthenticated' as const }
  if (session.user.name !== ADMIN_USERNAME) return { session: null, err: 'forbidden' as const }
  return { session, err: null }
}

export async function GET() {
  const { err } = await requireAdmin()
  if (err) return NextResponse.json({ error: err }, { status: err === 'forbidden' ? 403 : 401 })
  const enabled = await isDemoMode()
  return NextResponse.json({ enabled })
}

export async function POST(req: NextRequest) {
  const { session, err } = await requireAdmin()
  if (err) return NextResponse.json({ error: err }, { status: err === 'forbidden' ? 403 : 401 })
  const body = await req.json().catch(() => ({}))
  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: '`enabled` must be boolean' }, { status: 400 })
  }
  await setDemoMode(body.enabled, session!.user!.name!)
  return NextResponse.json({ enabled: body.enabled })
}
