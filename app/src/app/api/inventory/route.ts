import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'

// Public endpoint — reads inventory.json. There are no secrets in it (see inventory.ts),
// so it is available without auth. The client caches via HTTP.

export const dynamic = 'force-dynamic'

export async function GET() {
  const inv = loadInventory()
  return NextResponse.json(inv, {
    headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' },
  })
}
