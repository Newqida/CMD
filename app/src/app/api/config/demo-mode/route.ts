import { NextResponse } from 'next/server'
import { isDemoMode } from '@/lib/appSettings'

// Public read-only endpoint for the proxy (src/proxy.ts) and the client-side banner.
// Not behind auth (the proxy (src/proxy.ts) may check it before auth runs).
// Returns a boolean only — no secrets.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const enabled = await isDemoMode()
    return NextResponse.json({ enabled }, {
      headers: {
        // Short cache — 5s, so the toggle takes effect almost immediately.
        'Cache-Control': 'public, max-age=5, s-maxage=5',
      },
    })
  } catch {
    // If the database is unavailable (incl. the first start before prisma db push) — default false.
    return NextResponse.json({ enabled: false }, { status: 200 })
  }
}
