'use client'

// Component selector of one key from the global aggStore.
// Returns a normalised status from which <DataStatus/> draws
// the right badge (loading / stale / error / missing / configured=false).

import { useSyncExternalStore } from 'react'
import { useAggOverride } from './aggOverride'
import { subscribe, getSnapshot } from './aggStore'
import type { AggEntry } from './agg'

export interface AggEntryStatus<T> {
  data:      T | null
  ts:        string | null
  ageSec:    number | null
  stale:     boolean          // the collector failed on the last tick
  staleReason: string | null  // why it failed, while the last good data is still shown
  error:     string | null    // no usable data: data.error or a collector error
  disabled:  boolean          // the collector is not polled on purpose: module off, or no source to read
  configured: boolean         // data.configured !== false
  exists:    boolean          // the key exists in the snapshot at all
  loading:   boolean          // the first snapshot has not arrived yet
}

// Subscribes to its own key only: a component re-renders when its entry changes (or the first snapshot
// arrives), not on every SSE patch of any key and not every second. The live "N s ago" is DataStatus's job
// (useNow); ageSec here is the age at render time.
const isLoading = () => { const s = getSnapshot(); return !s.connected && Object.keys(s.entries).length === 0 }

// What a consumer gets for one entry. Pure, so the rules below are covered by test/aggEntry.test.ts
// without a DOM: the hook only subscribes and calls this.
export function readEntry<T>(entry: AggEntry<T> | undefined, loading: boolean, now = Date.now()): AggEntryStatus<T> {
  if (!entry) {
    return {
      data: null, ts: null, ageSec: null,
      stale: false, staleReason: null, error: null,
      disabled: false, configured: true, exists: false,
      loading,
    }
  }

  // data may be an object with error/configured properties — a convention
  // of the collectors in src/lib/collect (power/thermal/zerotier/hostTemps).
  const dataObj = entry.data as unknown as { error?: string | null; configured?: boolean; disabled?: boolean }
  // data itself is an error object — nothing to show; otherwise a failed run only makes it stale.
  // A collector that never once succeeded leaves `data: { error }` in the store (lib/collect/store.ts),
  // and that object used to reach the components: truthy, so a tile walked straight into `data.cpu.toFixed`
  // and took the whole page down with it. An error entry carries no data, and that is what consumers get.
  const error = dataObj?.error ?? null
  // a collector that is not polled on purpose writes `{ disabled: true }` — a marker, not data
  const disabled = dataObj?.disabled === true
  const configured = dataObj?.configured !== false
  const staleReason = entry.stale && !error ? entry.error ?? null : null

  const ageSec = Math.floor((now - Date.parse(entry.ts)) / 1000)
  return {
    data: error || disabled ? null : entry.data,
    ts: entry.ts,
    ageSec: Number.isFinite(ageSec) ? ageSec : null,
    stale: entry.stale,
    staleReason,
    error,
    disabled,
    configured,
    exists: true,
    loading: false,
  }
}

export function useAggEntry<T = unknown>(key: string): AggEntryStatus<T> {
  const override = useAggOverride()
  const live = useSyncExternalStore(subscribe, () => getSnapshot().entries[key], () => undefined) as AggEntry<T> | undefined
  const liveLoading = useSyncExternalStore(subscribe, isLoading, () => true)
  // another machine's dashboard: its entries, never this installation's (aggOverride.tsx)
  const entry = override ? override.entries[key] as AggEntry<T> | undefined : live
  const loading = override ? override.loading : liveLoading
  // the age at render time; consumers that show a ticking age use useNow() instead of re-rendering every hook user
  // eslint-disable-next-line react-hooks/purity -- a snapshot value, deliberately not a subscription
  return readEntry<T>(entry, loading, Date.now())
}
