import { NextResponse } from 'next/server'
import { isDemoMode } from '@/lib/appSettings'

// Public read-only endpoint для middleware и client-side banner.
// Не под auth (middleware сам может проверять, до того как auth прогонится).
// Возвращает только boolean — никаких secrets.

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const enabled = await isDemoMode()
    return NextResponse.json({ enabled }, {
      headers: {
        // Короткий cache — 5s, чтобы toggle-эффект был почти сразу.
        'Cache-Control': 'public, max-age=5, s-maxage=5',
      },
    })
  } catch {
    // Если БД недоступна (в т.ч. первый запуск, до prisma db push) — default false.
    return NextResponse.json({ enabled: false }, { status: 200 })
  }
}
