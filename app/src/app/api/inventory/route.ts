import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'

// Reads inventory.json. The proxy (src/proxy.ts) requires a session (or demo mode), so the answer is private:
// the browser may keep it briefly, shared caches must not.

export const dynamic = 'force-dynamic'

export async function GET() {
  const inv = loadInventory()
  return NextResponse.json(inv, {
    headers: { 'Cache-Control': 'private, max-age=30' },
  })
}
