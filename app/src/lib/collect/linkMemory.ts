// Память связей для схемы железа: чтобы отключённый кабель или пропавший модуль не исчезал со схемы молча.
// Для каждого звена помним, когда оно последний раз было на связи. Если связи нет:
//   • была недавно (моложе LOST_TTL)  → «потеряна с такого-то времени», на схеме красным;
//   • давно или не было никогда       → просто «не подключено», серым.
// Перекоммутация: когда в группе впервые появляется новое звено (кабель переставили в другой порт),
// старые потери этой группы считаются закрытыми и красное гаснет сразу.
// Хранится в таблице настроек (ключ hwLinkMemory), чтобы переживать перезапуск.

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
  /** звено сейчас на связи? Возвращает время потери (мс) или null, если связь есть / потери нет */
  see: (group: string, id: string, up: boolean, ttlMs?: number) => number | null
  /** первая загрузка: память пуста, её можно наполнить из истории Prometheus */
  needsSeed: boolean
  /** записать «последний раз было на связи» из истории, если своей отметки ещё нет */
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
          // новое звено в группе, где уже что-то знали, — кабель переставили: прежние потери закрываем
          if (Object.keys(s.lastUp).some((x) => x.startsWith(`${group}|`))) s.recabled[group] = now
          dirty = true; savedAt = 0
        }
        s.lastUp[k] = now
        dirty = true
        return null
      }
      const last = s.lastUp[k]
      if (!last || now - last > ttlMs || last < (s.recabled[group] ?? 0)) return null
      // только что пропало — сохраняем сразу, чтобы перезапуск не стёр отметку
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
