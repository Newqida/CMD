import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { setNotificationsEnabled, isNotificationsEnabled } from '@/lib/appSettings'

export const dynamic = 'force-dynamic'

async function requireAdmin() {
  const session = await getServerSession(authOptions)
  if (!session?.user) return { session: null, err: 'unauthenticated' as const }
  if (session.user.role !== 'admin') return { session: null, err: 'forbidden' as const }
  return { session, err: null }
}

export async function GET() {
  const { err } = await requireAdmin()
  if (err) return NextResponse.json({ error: err }, { status: err === 'forbidden' ? 403 : 401 })
  const enabled = await isNotificationsEnabled()
  return NextResponse.json({ enabled })
}

export async function POST(req: NextRequest) {
  const { session, err } = await requireAdmin()
  if (err) return NextResponse.json({ error: err }, { status: err === 'forbidden' ? 403 : 401 })
  const body = await req.json().catch(() => ({}))
  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: '`enabled` must be boolean' }, { status: 400 })
  }
  await setNotificationsEnabled(body.enabled, session!.user.name ?? 'unknown')
  return NextResponse.json({ enabled: body.enabled })
}
