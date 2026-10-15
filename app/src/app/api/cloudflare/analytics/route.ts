import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getAnalytics, isConfigured } from '@/lib/cloudflare'

// GET /api/cloudflare/analytics?days=7 — 1..30 (Free tier 7d).
// Response: {configured, since, until, days[], totals}.
// Admin-only (analytics — sensitive data).

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const s = await getServerSession(authOptions)
  if (s?.user?.name !== ADMIN_USERNAME) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({ configured: false, hint: 'Set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID' })
  }
  const url = new URL(req.url)
  const n = parseInt(url.searchParams.get('days') ?? '7', 10)
  const days = Number.isFinite(n) && n >= 1 && n <= 30 ? n : 7
  const a = await getAnalytics(days)
  if (!a) return NextResponse.json({ configured: true, error: 'analytics fetch failed' }, { status: 502 })
  return NextResponse.json({ configured: true, ...a })
}
