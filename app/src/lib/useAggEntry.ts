'use client'

// Component selector of one key from the global aggStore.
// Returns a normalised status from which <DataStatus/> draws
// the right badge (loading / stale / error / missing / configured=false).

import { useSyncExternalStore, useEffect, useState } from 'react'
import { subscribe, getSnapshot, getServerSnapshot } from './aggStore'
import type { AggEntry } from './agg'

export interface AggEntryStatus<T> {
  data:      T | null
  ts:        string | null
  ageSec:    number | null
  stale:     boolean          // the collector failed on the last tick
  error:     string | null    // either data.error or a collector error
  configured: boolean         // data.configured !== false
  exists:    boolean          // the key exists in the snapshot at all
  loading:   boolean          // the first snapshot has not arrived yet
}

// Ticks every 1s so ageSec updates live in the UI without re-rendering the whole store.
function useSecondTick(): number {
  const [t, setT] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setT(x => x + 1), 1000)
    return () => clearInterval(id)
  }, [])
  return t
}

export function useAggEntry<T = unknown>(key: string): AggEntryStatus<T> {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  useSecondTick()   // just trigger a re-render every second for ageSec

  const entry = state.entries[key] as AggEntry<T> | undefined
  const loading = !state.connected && Object.keys(state.entries).length === 0

  if (!entry) {
    return {
      data: null, ts: null, ageSec: null,
      stale: false, error: null,
      configured: true, exists: false,
      loading,
    }
  }

  // data may be an object with error/configured properties — a convention
  // of the collectors in src/lib/collect (power/thermal/zerotier/hostTemps).
  const dataObj = entry.data as unknown as { error?: string | null; configured?: boolean }
  const error = dataObj?.error ?? null
  const configured = dataObj?.configured !== false

  const ageSec = Math.floor((Date.now() - Date.parse(entry.ts)) / 1000)
  return {
    data: entry.data,
    ts: entry.ts,
    ageSec: Number.isFinite(ageSec) ? ageSec : null,
    stale: entry.stale,
    error,
    configured,
    exists: true,
    loading: false,
  }
}
