// Clients — who the sites belong to. A layer above the site, and an optional one: an installation looking
// after its own iron has nobody to name, and nothing here becomes required because this table exists.
//
// What a client is for: when one CMD looks after the sites of several owners, every summary, map heading and
// report says whose site it is, and a site can be handed over by changing one field instead of moving its
// servers. Who may *see* a client's sites is still said per site (lib/access.ts) — a grant on the client as
// a whole waits until somebody has enough sites for that to be the shorter way to say it.

import { prisma } from './prisma'
import { siteSlug } from './sites'

export interface ClientRow {
  id: number
  slug: string
  name: string
  notes: string | null
  /** how many sites this client has, so the list says what deleting one would orphan */
  sites: number
}

const NAME_MAX = 80
const SLUG_MAX = 60

export async function listClients(): Promise<ClientRow[]> {
  const rows = await prisma.client.findMany({
    orderBy: { name: 'asc' },
    include: { _count: { select: { sites: true } } },
  })
  return rows.map((c: (typeof rows)[number]) => ({
    id: c.id, slug: c.slug, name: c.name, notes: c.notes, sites: c._count.sites,
  }))
}

export async function createClient(input: { name: string; slug?: string; notes?: string | null }): Promise<ClientRow | { error: string }> {
  const name = input.name.trim().slice(0, NAME_MAX)
  if (!name) return { error: 'name is required' }
  const slug = (input.slug?.trim() || siteSlug(name)).slice(0, SLUG_MAX)
  if (await prisma.client.findUnique({ where: { slug }, select: { id: true } })) return { error: 'slug is taken' }
  const c = await prisma.client.create({ data: { name, slug, notes: input.notes?.trim() || null } })
  return { id: c.id, slug: c.slug, name: c.name, notes: c.notes, sites: 0 }
}

export async function updateClient(id: number, patch: { name?: string; notes?: string | null }): Promise<boolean> {
  const data: { name?: string; notes?: string | null } = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim().slice(0, NAME_MAX)
    if (!name) return false
    data.name = name
  }
  if (patch.notes !== undefined) data.notes = patch.notes?.trim() || null
  if (Object.keys(data).length === 0) return false
  const r = await prisma.client.updateMany({ where: { id }, data })
  return r.count > 0
}

/**
 * Deleting a client leaves its sites standing, with nobody named: a client is a label on a site, and losing
 * the label must never take the iron with it. The sites are reported back so the answer can say what just
 * became unassigned.
 */
export async function deleteClient(id: number): Promise<{ ok: true; sites: number } | { error: string }> {
  const c = await prisma.client.findUnique({ where: { id }, select: { _count: { select: { sites: true } } } })
  if (!c) return { error: 'no such client' }
  await prisma.client.delete({ where: { id } })
  return { ok: true, sites: c._count.sites }
}
