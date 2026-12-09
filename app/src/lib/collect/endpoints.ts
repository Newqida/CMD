// Where this site's data is read from, kept in memory.
//
// Since 1.3.0 a site's Prometheus, Loki and Alertmanager live in the database (Settings → Sites →
// Connection), one row per site. The clients that use them are synchronous and are called from every page
// and every collector, so the rows are held in a small cache that the collector loop refreshes; the
// database stays the source of truth, memory is only how a sync caller reaches it.
//
// An installation with no rows — which is every installation until someone adds one — keeps working exactly
// as before: `.env` first, then site.json. Adding a connection takes over without a restart, and deleting
// it hands the address back to `.env`.

import { logger } from '@/lib/logger'
import type { ConnectionKind } from '@/lib/connections'

export interface Endpoint {
  url: string
  /** basic auth, when the connection was given a user and a password */
  auth?: { username: string; password: string }
  /** a bearer token, when it was given one instead */
  token?: string
}

const CACHE = '__cmd_site_endpoints__'
const REFRESH_EVERY_MS = 30_000

interface Cache { at: number; byKind: Map<ConnectionKind, Endpoint> }

function cache(): Cache {
  const g = globalThis as unknown as Record<string, Cache | undefined>
  return (g[CACHE] ??= { at: 0, byKind: new Map() })
}

/** The address stored for this kind on the site CMD looks after, or null when nothing is stored. */
export function endpoint(kind: ConnectionKind): Endpoint | null {
  return cache().byKind.get(kind) ?? null
}

/** Reads the site's connections into the cache. Called by the collector loop; failure is not fatal — the
 *  previous addresses stay, and `.env` is behind them anyway. */
export async function refreshEndpoints(force = false): Promise<void> {
  const c = cache()
  if (!force && Date.now() - c.at < REFRESH_EVERY_MS) return
  try {
    // imported here, not at the top: a page that never touches endpoints should not pull in Prisma
    const { prisma } = await import('@/lib/prisma')
    const { openFields } = await import('@/lib/secretBox')
    const site = await prisma.site.findFirst({ where: { isDefault: true }, select: { id: true } })
    if (!site) { c.at = Date.now(); return }
    const rows = await prisma.connection.findMany({
      where: { siteId: site.id, enabled: true },
      orderBy: { id: 'asc' },
      select: { kind: true, url: true, secret: true },
    })
    const next = new Map<ConnectionKind, Endpoint>()
    for (const r of rows) {
      // the first row of a kind wins: one address per kind is what the clients can use today
      if (next.has(r.kind as ConnectionKind)) continue
      const s = openFields(r.secret)
      next.set(r.kind as ConnectionKind, {
        url: r.url,
        auth: s.username && s.password ? { username: s.username, password: s.password } : undefined,
        token: s.token || undefined,
      })
    }
    c.byKind = next
    c.at = Date.now()
  } catch (err) {
    logger.warn({ err: err instanceof Error ? err.message : String(err) }, 'could not read the site connections, keeping the previous addresses')
  }
}
