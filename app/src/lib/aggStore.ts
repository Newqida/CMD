// Client-side single source of truth for aggregator snapshot.
// Relies on the SSE subscription through AggProvider in the root layout, which opens
// the EventSource and calls setEntries(init) + patchEntry(change).
//
// Components use useAggEntry(key) through useSyncExternalStore.
//
// Fallback: if SSE drops, AggProvider starts polling.

import type { AggEntry } from './agg'

type Entries = Record<string, AggEntry | undefined>

interface AggState {
  entries: Entries
  connected: boolean          // SSE active
  lastEventAt: number         // ts of the last change/init (ms)
  error: string | null        // provider error, if any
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

// SSR / initial paint — a stable empty state, so hydration does not complain.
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
