'use client'

// Компонентский селектор одного ключа из глобального aggStore.
// Возвращает нормализованный статус, из которого <DataStatus/> сам рисует
// нужный бейдж (loading / stale / error / missing / configured=false).

import { useSyncExternalStore, useEffect, useState } from 'react'
import { subscribe, getSnapshot, getServerSnapshot } from './aggStore'
import type { AggEntry } from './agg'

export interface AggEntryStatus<T> {
  data:      T | null
  ts:        string | null
  ageSec:    number | null
  stale:     boolean          // от агрегатора: коллектор упал в last tick
  error:     string | null    // либо data.error, либо коллектор-error
  configured: boolean         // data.configured !== false
  exists:    boolean          // key вообще есть в snapshot'е
  loading:   boolean          // ещё не приехал первый snapshot
}

// Ticks every 1s, чтобы ageSec живо обновлялся в UI без re-render всего стора.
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
  useSecondTick()   // просто дёргаем re-render раз в секунду для ageSec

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

  // data может быть объектом со свойствами error/configured — это конвенция
  // от коллекторов src/lib/collect (power/thermal/zerotier/hostTemps).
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
