import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { isTerminalForAll, setTerminalForAll } from '@/lib/appSettings'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error
  return NextResponse.json({ enabled: await isTerminalForAll() })
}

export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const body = await req.json().catch(() => ({}))
  if (typeof body.enabled !== 'boolean') return NextResponse.json({ error: '`enabled` must be boolean' }, { status: 400 })
  await setTerminalForAll(body.enabled, session.user?.name ?? 'unknown')
  return NextResponse.json({ enabled: body.enabled })
}
