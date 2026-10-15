// Link memory for the hardware diagram: so an unplugged cable or a missing module does not silently vanish.
// For every link we remember when it was last up. If it is down:
//   • it was up recently (younger than LOST_TTL)  → "lost since …", red on the diagram;
//   • long ago or never                             → simply "not connected", grey.
// Re-cabling: when a new link appears in a group for the first time (the cable moved to another port),
// the old losses of that group count as closed and the red goes away at once.
// Stored in the settings table (key hwLinkMemory) to survive restarts.

import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'

const KEY = 'hwLinkMemory'
const LOST_TTL_MS = Number(process.env.LINK_LOST_DAYS ?? 7) * 86_400_000
const SAVE_EVERY_MS = 10 * 60_000

interface State { lastUp: Record<string, number>; recabled: Record<string, number>; seeded?: boolean }
let state: State | null = null
let dirty = false
let savedAt = 0

async function load(): Promise<State> {
  if (state) return state
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
    const parsed = row ? (JSON.parse(row.value) as Partial<State>) : {}
    state = { lastUp: parsed.lastUp ?? {}, recabled: parsed.recabled ?? {}, seeded: parsed.seeded }
  } catch (e) {
    logger.warn({ audit: 'link-memory', err: e instanceof Error ? e.message : String(e) }, 'link memory unavailable, starting empty')
    state = { lastUp: {}, recabled: {} }
  }
  return state
}

export interface LinkMemory {
  /** is the link up now? Returns the loss time (ms) or null if it is up / nothing was lost */
  see: (group: string, id: string, up: boolean, ttlMs?: number) => number | null
  /** first load: the memory is empty and can be filled from Prometheus history */
  needsSeed: boolean
  /** record "last seen up" from history unless there is our own mark already */
  seed: (group: string, id: string, lastUpMs: number) => void
  seedDone: () => void
  flush: () => Promise<void>
}

export async function openLinkMemory(now = Date.now()): Promise<LinkMemory> {
  const s = await load()
  return {
    needsSeed: !s.seeded,
    seed(group, id, lastUpMs) { const k = `${group}|${id}`; if (!(k in s.lastUp)) { s.lastUp[k] = lastUpMs; dirty = true; savedAt = 0 } },
    seedDone() { s.seeded = true; dirty = true; savedAt = 0 },
    see(group, id, up, ttlMs = LOST_TTL_MS) {
      const k = `${group}|${id}`
      if (up) {
        if (!(k in s.lastUp)) {
          // a new link in a group we already knew — the cable was moved: close the earlier losses
          if (Object.keys(s.lastUp).some((x) => x.startsWith(`${group}|`))) s.recabled[group] = now
          dirty = true; savedAt = 0
        }
        s.lastUp[k] = now
        dirty = true
        return null
      }
      const last = s.lastUp[k]
      if (!last || now - last > ttlMs || last < (s.recabled[group] ?? 0)) return null
      // just went down — save immediately so a restart does not erase the mark
      if (now - last < 120_000) savedAt = 0
      return last
    },
    async flush() {
      if (!dirty || now - savedAt < SAVE_EVERY_MS) return
      try {
        const value = JSON.stringify(s)
        await prisma.appSetting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } })
        dirty = false; savedAt = now
      } catch (e) {
        logger.warn({ audit: 'link-memory', err: e instanceof Error ? e.message : String(e) }, 'link memory save failed')
      }
    },
  }
}
