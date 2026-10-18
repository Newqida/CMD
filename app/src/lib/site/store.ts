// Site edits made in the UI. Stored in the settings table (key siteOverrides) as { section: value }
// and applied on top of site.json (see applySite in lib/inventory.ts). The file stays the original description:
// "reset section" restores the value from the file.
//
// inventory.ts is read synchronously and from many places, so the edits live in process memory (globalThis)
// and are reloaded from the database at start, every 30 seconds and right after a save.

import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import type { Section } from './schema'

const KEY = 'siteOverrides'
type Overrides = Partial<Record<Section, unknown>>
const G = globalThis as unknown as { __cmdSiteOverrides?: Overrides; __cmdSiteVersion?: number; __cmdSiteSync?: boolean; __cmdSiteLoadError?: string }

function apply(next: Overrides) {
  if (JSON.stringify(G.__cmdSiteOverrides ?? {}) === JSON.stringify(next)) return
  G.__cmdSiteOverrides = next
  G.__cmdSiteVersion = (G.__cmdSiteVersion ?? 0) + 1     // invalidates the loadInventory() cache
}

// Throws when the database is unavailable or the stored JSON is broken.
async function readOverrides(): Promise<Overrides> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
  if (!row) return {}
  const parsed = JSON.parse(row.value) as unknown
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('siteOverrides is not an object')
  return parsed as Overrides
}

// Background reload (start, every 30 s): on failure the edits already in memory stay in use.
export async function loadSiteOverrides(): Promise<Overrides> {
  try {
    apply(await readOverrides())
    if (G.__cmdSiteLoadError) logger.info({ audit: 'site' }, 'site overrides available again')
    G.__cmdSiteLoadError = undefined
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (G.__cmdSiteLoadError !== msg) logger.error({ audit: 'site', err: msg }, 'site overrides unavailable, keeping the ones in memory')
    G.__cmdSiteLoadError = msg
  }
  return G.__cmdSiteOverrides ?? {}
}

/** Why the last reload of the site edits failed; undefined — fine. */
export const siteOverridesError = (): string | undefined => G.__cmdSiteLoadError

export function startSiteSync(): void {
  if (G.__cmdSiteSync) return
  G.__cmdSiteSync = true
  setInterval(() => { void loadSiteOverrides() }, 30_000).unref()
}

async function write(next: Overrides, user: string) {
  const value = JSON.stringify(next)
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value, updatedBy: user }, create: { key: KEY, value, updatedBy: user } })
  apply(next)
}

// Save and reset read the current edits strictly: if they cannot be read, saving on top of an empty object
// would silently drop every other section — so the save fails instead.
export async function saveSection(section: Section, value: unknown, user: string): Promise<void> {
  const cur = await readOverrides()
  await write({ ...cur, [section]: value }, user)
  logger.info({ audit: 'site', user, section }, 'site section saved')
}

export async function resetSection(section: Section, user: string): Promise<void> {
  const cur = { ...(await readOverrides()) }
  delete cur[section]
  await write(cur, user)
  logger.info({ audit: 'site', user, section }, 'site section reset to file')
}

export const overriddenSections = (): string[] => Object.keys(G.__cmdSiteOverrides ?? {})
