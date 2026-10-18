import { NextResponse } from 'next/server'
import { existsSync } from 'fs'
import { prisma } from '@/lib/prisma'
import { collectorHealth } from '@/lib/collect'
import { brokenConfigFiles } from '@/lib/inventory'
import { siteOverridesError } from '@/lib/site/store'

// /api/health — for the Docker healthcheck and external uptime checks. Public, so it names
// failing collectors but never error texts.
//   503 "error"    — the database does not answer (the app cannot work)
//   200 "degraded" — the app runs, but collectors keep failing or have not succeeded for 3 intervals,
//                    the database migration failed at start (routes on new tables return errors),
//                    or site.json / inventory.json / the stored site edits cannot be read
//   200 "ok"
// A degraded source (Prometheus or Proxmox down) is no reason for Docker to restart the app, hence 200.
export const dynamic = 'force-dynamic'

// written by the start command in the Dockerfile when scripts/db-migrate.sh fails
const DB_MIGRATE_FAILED = '/tmp/cmd-db-migrate.failed'

export async function GET() {
  const startedAt = Date.now()

  try {
    // A light database ping — no data read.
    await prisma.$queryRaw`SELECT 1`
  } catch {
    return NextResponse.json(
      { status: 'error', db: 'down', responseTimeMs: Date.now() - startedAt, timestamp: new Date().toISOString() },
      { status: 503 },
    )
  }

  const now = Date.now()
  const uptimeMs = process.uptime() * 1000
  const failing: string[] = []
  for (const c of collectorHealth()) {
    if (c.disabled) continue
    const late = c.lastOkAt === null ? uptimeMs > 3 * c.intervalMs : now - c.lastOkAt > 3 * c.intervalMs
    if (c.failures > 0 || late) failing.push(c.name)
  }
  const schemaFailed = existsSync(DB_MIGRATE_FAILED)
  const configBroken = brokenConfigFiles().length > 0 || siteOverridesError() !== undefined
  const degraded = failing.length > 0 || schemaFailed || configBroken

  return NextResponse.json(
    {
      status: degraded ? 'degraded' : 'ok',
      db: 'up',
      schema: schemaFailed ? 'migrate_failed' : 'ok',
      config: configBroken ? 'broken' : 'ok',
      collectors: { total: collectorHealth().length, failing },
      uptime: process.uptime(),
      responseTimeMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    },
    { status: 200 },
  )
}
