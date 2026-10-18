// In-process snapshot store.
// Collectors put(key, data), /api/agg/* read snapshot(), the SSE
// /api/agg/stream subscribes to 'change' events.
//
// Singleton through globalThis: Next.js may load the module in several
// bundles (instrumentation + route handlers) — there must be one store.

import { EventEmitter } from 'node:events'

export type Level = 'fast' | 'normal' | 'ipmi' | 'slow'

export interface Entry<T = unknown> {
  ts: string          // when `data` was collected
  stale: boolean      // the last run failed; `data` is the last good result (or `{error}` if there never was one)
  data: T
  error?: string      // why the last run failed (only while stale)
  failedAt?: string   // when the last run failed
}

interface StoreState {
  map: Map<string, Entry>
  events: EventEmitter
}

const GLOBAL_KEY = '__cmd_collect_store__'
const g = globalThis as unknown as { [GLOBAL_KEY]?: StoreState }

function init(): StoreState {
  const events = new EventEmitter()
  // Every SSE client is a listener; avoid MaxListenersExceededWarning.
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

// A failed run keeps the last good data (marked stale, with the error and the time it failed) instead of
// replacing it with `{error}`: the UI keeps showing the last known state with a warning, not an empty card.
// Without earlier good data the entry is `{error}` as before.
export function putFailure(key: string, error: string): void {
  const prev = state.map.get(key)
  const now = new Date().toISOString()
  const hasGood = prev !== undefined && !isErrorData(prev.data)
  const entry: Entry = hasGood
    ? { ts: prev!.ts, stale: true, data: prev!.data, error, failedAt: now }
    : { ts: now, stale: true, data: { error }, error, failedAt: now }
  state.map.set(key, entry)
  state.events.emit('change', { key, entry })
}

function isErrorData(d: unknown): boolean {
  return typeof d === 'object' && d !== null && Object.keys(d).length === 1 && 'error' in d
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

// Level by key prefix ("fast.bandwidth" → "fast").
export function levelOf(key: string): Level | null {
  const prefix = key.slice(0, key.indexOf('.'))
  return prefix === 'fast' || prefix === 'normal' || prefix === 'ipmi' || prefix === 'slow' ? prefix : null
}
