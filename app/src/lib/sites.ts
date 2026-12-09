// Sites — the objects one CMD looks after. A fresh installation has exactly one, created by the migration and
// marked as the default; everything that has no site of its own belongs to it, so nothing is ever orphaned.
//
// A site is not a location: inside a site there are locations (a room, a rack, a city), and inside those the
// machines. The installation as a whole is not a site either — it is just CMD. Above the site there may be a
// client (lib/clients.ts), when one CMD looks after somebody else's sites as well.

import { prisma } from './prisma'

export interface SiteRow {
  id: number
  slug: string
  name: string
  notes: string | null
  isDefault: boolean
  /** whose site this is; null is the usual case — your own iron has nobody to name */
  clientId: number | null
  clientName: string | null
  servers: number
  devices: number
}

const SLUG_MAX = 60
const NAME_MAX = 80

/** A slug people can read in a URL: latin letters, digits and dashes. */
export function siteSlug(name: string): string {
  const base = name.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  const cyr: Record<string, string> = {
    а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'i', к: 'k', л: 'l',
    м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh',
    щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
  }
  const latin = [...base].map((ch) => cyr[ch] ?? ch).join('')
  return latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, SLUG_MAX) || 'site'
}

export async function listSites(): Promise<SiteRow[]> {
  const rows = await prisma.site.findMany({
    orderBy: [{ isDefault: 'desc' }, { name: 'asc' }],
    include: { _count: { select: { agents: true, devices: true } }, client: { select: { id: true, name: true } } },
  })
  return rows.map((s: (typeof rows)[number]) => ({
    id: s.id, slug: s.slug, name: s.name, notes: s.notes, isDefault: s.isDefault,
    clientId: s.client?.id ?? null, clientName: s.client?.name ?? null,
    servers: s._count.agents, devices: s._count.devices,
  }))
}

/** The site new things belong to when nobody says otherwise. */
export async function defaultSite(): Promise<{ id: number; slug: string; name: string } | null> {
  return prisma.site.findFirst({ where: { isDefault: true }, select: { id: true, slug: true, name: true } })
}

export async function createSite(input: { name: string; slug?: string; notes?: string | null; clientId?: number | null }): Promise<SiteRow | { error: string }> {
  const name = input.name.trim().slice(0, NAME_MAX)
  if (!name) return { error: 'name is required' }
  const slug = (input.slug?.trim() || siteSlug(name)).slice(0, SLUG_MAX)
  if (await prisma.site.findUnique({ where: { slug }, select: { id: true } })) return { error: 'slug is taken' }
  if (input.clientId != null && !(await prisma.client.findUnique({ where: { id: input.clientId }, select: { id: true } }))) {
    return { error: 'no such client' }
  }
  const s = await prisma.site.create({
    data: { name, slug, notes: input.notes?.trim() || null, clientId: input.clientId ?? null },
    include: { client: { select: { id: true, name: true } } },
  })
  return {
    id: s.id, slug: s.slug, name: s.name, notes: s.notes, isDefault: s.isDefault,
    clientId: s.client?.id ?? null, clientName: s.client?.name ?? null, servers: 0, devices: 0,
  }
}

export async function updateSite(
  id: number,
  patch: { name?: string; notes?: string | null; clientId?: number | null },
): Promise<boolean> {
  const data: { name?: string; notes?: string | null; clientId?: number | null } = {}
  if (patch.name !== undefined) {
    const name = patch.name.trim().slice(0, NAME_MAX)
    if (!name) return false
    data.name = name
  }
  if (patch.notes !== undefined) data.notes = patch.notes?.trim() || null
  if (patch.clientId !== undefined) {
    // a client that does not exist would silently unassign the site; refuse instead
    if (patch.clientId !== null && !(await prisma.client.findUnique({ where: { id: patch.clientId }, select: { id: true } }))) {
      return false
    }
    data.clientId = patch.clientId
  }
  if (Object.keys(data).length === 0) return false
  const r = await prisma.site.updateMany({ where: { id }, data })
  return r.count > 0
}

/** The default site is never deleted: it is what everything falls back to. */
export async function deleteSite(id: number): Promise<{ ok: true } | { error: string }> {
  const s = await prisma.site.findUnique({ where: { id }, select: { isDefault: true, _count: { select: { agents: true, devices: true } } } })
  if (!s) return { error: 'no such site' }
  if (s.isDefault) return { error: 'the default site cannot be deleted' }
  if (s._count.agents > 0 || s._count.devices > 0) return { error: 'move its servers and devices first' }
  await prisma.site.delete({ where: { id } })
  return { ok: true }
}
