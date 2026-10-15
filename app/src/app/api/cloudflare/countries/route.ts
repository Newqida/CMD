import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getCountries, isConfigured } from '@/lib/cloudflare'

// GET /api/cloudflare/countries — country → requests over the last 23h.
// Admin-only. GraphQL httpRequestsAdaptive quota — max 1d range.
// Sorted by requests, descending.

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export const dynamic = 'force-dynamic'

export async function GET() {
  const s = await getServerSession(authOptions)
  if (s?.user?.name !== ADMIN_USERNAME) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  if (!isConfigured()) {
    return NextResponse.json({ configured: false, hint: 'Set CLOUDFLARE_API_TOKEN + CLOUDFLARE_ZONE_ID' })
  }
  const countries = await getCountries(23)
  return NextResponse.json({ configured: true, countries, ts: Math.floor(Date.now() / 1000) })
}
