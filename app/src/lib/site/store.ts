// Правки площадки, сделанные с сайта. Хранятся в таблице настроек (ключ siteOverrides) как { раздел: значение }
// и накладываются поверх site.json (см. applySite в lib/inventory.ts). Файл остаётся исходным описанием:
// «сбросить раздел» возвращает значение из файла.
//
// inventory.ts читается синхронно и из многих мест, поэтому правки лежат в памяти процесса (globalThis)
// и подтягиваются из базы при старте, раз в 30 секунд и сразу после сохранения.

import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import type { Section } from './schema'

const KEY = 'siteOverrides'
type Overrides = Partial<Record<Section, unknown>>
const G = globalThis as unknown as { __cmdSiteOverrides?: Overrides; __cmdSiteVersion?: number; __cmdSiteSync?: boolean }

function apply(next: Overrides) {
  if (JSON.stringify(G.__cmdSiteOverrides ?? {}) === JSON.stringify(next)) return
  G.__cmdSiteOverrides = next
  G.__cmdSiteVersion = (G.__cmdSiteVersion ?? 0) + 1     // сбрасывает кэш loadInventory()
}

export async function loadSiteOverrides(): Promise<Overrides> {
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
    apply(row ? (JSON.parse(row.value) as Overrides) : {})
  } catch (e) {
    logger.warn({ audit: 'site', err: e instanceof Error ? e.message : String(e) }, 'site overrides unavailable')
  }
  return G.__cmdSiteOverrides ?? {}
}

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

export async function saveSection(section: Section, value: unknown, user: string): Promise<void> {
  const cur = await loadSiteOverrides()
  await write({ ...cur, [section]: value }, user)
  logger.info({ audit: 'site', user, section }, 'site section saved')
}

export async function resetSection(section: Section, user: string): Promise<void> {
  const cur = { ...(await loadSiteOverrides()) }
  delete cur[section]
  await write(cur, user)
  logger.info({ audit: 'site', user, section }, 'site section reset to file')
}

export const overriddenSections = (): string[] => Object.keys(G.__cmdSiteOverrides ?? {})
