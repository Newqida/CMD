// Client-side single source of truth for aggregator snapshot.
// Полагается на SSE-подписку через AggProvider на root layout: там ставится
// EventSource, который зовёт setEntries(init) + patchEntry(change).
//
// Компоненты используют useAggEntry(key) через useSyncExternalStore.
//
// Fallback: если SSE отвалился, AggProvider начинает polling.

import type { AggEntry } from './agg'

type Entries = Record<string, AggEntry | undefined>

interface AggState {
  entries: Entries
  connected: boolean          // SSE активен
  lastEventAt: number         // ts последнего change/init (ms)
  error: string | null        // ошибка провайдера, если любая
}

let state: AggState = {
  entries: {},
  connected: false,
  lastEventAt: 0,
  error: null,
}

const listeners = new Set<() => void>()

function emit(): void {
  listeners.forEach((l) => l())
}

export function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function getSnapshot(): AggState {
  return state
}

// SSR / initial paint — стабильный пустой стейт, чтоб hydration не ругался.
const emptyState: AggState = { entries: {}, connected: false, lastEventAt: 0, error: null }
export function getServerSnapshot(): AggState {
  return emptyState
}

// ---- mutators (called from AggProvider only) ----

export function setEntries(entries: Entries): void {
  state = { ...state, entries: { ...state.entries, ...entries }, lastEventAt: Date.now(), error: null }
  emit()
}

export function patchEntry(key: string, entry: AggEntry): void {
  state = {
    ...state,
    entries: { ...state.entries, [key]: entry },
    lastEventAt: Date.now(),
    error: null,
  }
  emit()
}

export function setConnected(connected: boolean, error: string | null = null): void {
  if (state.connected === connected && state.error === error) return
  state = { ...state, connected, error }
  emit()
}
