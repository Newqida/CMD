// In-process snapshot store — то, что раньше жило в aggregator (aggregator store.ts).
// Коллекторы кладут put(key, data), /api/agg/* читают snapshot(), SSE
// /api/agg/stream подписывается на events 'change'.
//
// Singleton через globalThis: Next.js может грузить модуль в нескольких
// бандлах (instrumentation + route handlers) — store должен быть один.

import { EventEmitter } from 'node:events'

export type Level = 'fast' | 'normal' | 'ipmi' | 'slow'

export interface Entry<T = unknown> {
  ts: string
  stale: boolean
  data: T
}

interface StoreState {
  map: Map<string, Entry>
  events: EventEmitter
}

const GLOBAL_KEY = '__cmd_collect_store__'
const g = globalThis as unknown as { [GLOBAL_KEY]?: StoreState }

function init(): StoreState {
  const events = new EventEmitter()
  // Каждый SSE-клиент — listener; не спамим MaxListenersExceededWarning.
  events.setMaxListeners(200)
  return { map: new Map(), events }
}

const state: StoreState = g[GLOBAL_KEY] ?? (g[GLOBAL_KEY] = init())

export const events = state.events

export function put<T>(key: string, data: T, stale = false): void {
  const entry: Entry<T> = { ts: new Date().toISOString(), stale, data }
  state.map.set(key, entry)
  state.events.emit('change', { key, entry })
}

export function get<T = unknown>(key: string): Entry<T> | undefined {
  return state.map.get(key) as Entry<T> | undefined
}

export function snapshot(level: Level | 'all'): Record<string, Entry | undefined> {
  const out: Record<string, Entry | undefined> = {}
  state.map.forEach((entry, key) => {
    if (level === 'all' || key.startsWith(`${level}.`)) out[key] = entry
  })
  return out
}

// Уровень по префиксу ключа ("fast.bandwidth" → "fast").
export function levelOf(key: string): Level | null {
  const prefix = key.slice(0, key.indexOf('.'))
  return prefix === 'fast' || prefix === 'normal' || prefix === 'ipmi' || prefix === 'slow' ? prefix : null
}
