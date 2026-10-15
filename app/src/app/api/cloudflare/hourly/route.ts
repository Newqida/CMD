import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getHourly, isConfigured } from '@/lib/cloudflare'

// GET /api/cloudflare/hourly?hours=24 — hourly rows (like CF Overview 24h).
// Admin-only. hours 1..168 (7d).

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const s = await getServerSession(authOptions)
  if (s?.user?.name !== ADMIN_USERNAME) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({ configured: false })
  }
  const url = new URL(req.url)
  const n = parseInt(url.searchParams.get('hours') ?? '24', 10)
  const hours = Number.isFinite(n) && n >= 1 && n <= 168 ? n : 24
  const rows = await getHourly(hours)
  return NextResponse.json({ configured: true, hours, rows, ts: Math.floor(Date.now() / 1000) })
}
