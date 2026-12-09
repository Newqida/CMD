import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { loadInventory } from '@/lib/inventory'
import { listConnections, createConnection, CONNECTION_KINDS } from '@/lib/connections'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

// POST /api/sites/<id>/from-files — take the addresses this installation keeps in its files
// (site.json / inventory.json, which describe the ONE site CMD was installed for) and store them as that
// site's connections.
//
// Why this exists: with several sites, a file on the hub's disk can only ever describe one of them. The
// first site keeps working from the files, and this turns what it has into rows — after which every site is
// described the same way, in the database, and the files are only the starting point of the first one.
//
// It never overwrites: a kind that already has a connection on this site is left alone and reported as
// skipped. Nothing here carries a secret — the files hold addresses, and a password or token is typed into
// the connection itself.

const idOf = (v: string): number | null => {
  const n = Number(v)
  return Number.isSafeInteger(n) && n > 0 ? n : null
}

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = idOf((await ctx.params).id)
  if (id === null) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  // filling in a site's own connections is running that site
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), id)
  if (denied) return denied

  const inv = loadInventory()
  const fromFiles: { kind: string; url: string }[] = [
    { kind: 'prometheus', url: inv.prometheus?.url ?? '' },
    { kind: 'loki', url: inv.loki?.url ?? '' },
    { kind: 'alertmanager', url: inv.alertmanager?.url ?? '' },
  ].filter((x) => CONNECTION_KINDS.includes(x.kind as never) && /^https?:\/\//.test(x.url.trim()))

  const existing = (await listConnections()).filter((c) => c.siteId === id)
  const added: string[] = []
  const skipped: string[] = []
  const failed: { kind: string; error: string }[] = []

  for (const item of fromFiles) {
    if (existing.some((c) => c.kind === item.kind)) {
      skipped.push(item.kind)
      continue
    }
    const made = await createConnection({ siteId: id, kind: item.kind, name: item.kind, url: item.url })
    if ('error' in made) failed.push({ kind: item.kind, error: made.error })
    else added.push(item.kind)
  }

  logger.info(
    { audit: 'site-from-files', site: id, added, skipped, by: session.user?.name },
    'addresses taken from the installation files',
  )
  return NextResponse.json({ added, skipped, failed, found: fromFiles.length })
}
