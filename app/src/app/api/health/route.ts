import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

// /api/health — for the Docker healthcheck.
// Not cached (we need the real status right now).
// Returns 200 if the database answers, otherwise 503.
// The Proxmox API is NOT checked here — it may be temporarily unavailable,
// which is no reason to call the app itself unhealthy.
export const dynamic = 'force-dynamic'

export async function GET() {
  const startedAt = Date.now()

  try {
    // A light database ping — no data read.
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
