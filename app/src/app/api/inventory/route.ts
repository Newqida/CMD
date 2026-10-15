import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'

// Public endpoint — читает inventory.json. Секретов внутри нет (см. inventory.ts),
// поэтому доступно без auth. Клиент кэширует ETag через HTTP.

export const dynamic = 'force-dynamic'

export async function GET() {
  const inv = loadInventory()
  return NextResponse.json(inv, {
    headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=300' },
  })
}
