import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

// /api/health — для Docker healthcheck.
// Не кешируется (нужен реальный статус сейчас).
// Возвращает 200 если БД отвечает, иначе 503.
// Proxmox API НЕ проверяется здесь — он может быть временно недоступен,
// это не повод считать само приложение unhealthy.
export const dynamic = 'force-dynamic'

export async function GET() {
  const startedAt = Date.now()

  try {
    // Лёгкий ping в БД — без чтения данных.
    await prisma.$queryRaw`SELECT 1`

    return NextResponse.json(
      {
        status: 'ok',
        db: 'up',
        uptime: process.uptime(),
        responseTimeMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      { status: 200 }
    )
  } catch (err) {
    return NextResponse.json(
      {
        status: 'error',
        db: 'down',
        error: err instanceof Error ? err.message : 'unknown',
        responseTimeMs: Date.now() - startedAt,
        timestamp: new Date().toISOString(),
      },
      { status: 503 }
    )
  }
}
