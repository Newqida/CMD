'use client'

import { useEffect, useState } from 'react'
import type { AggSnapshot, Level } from './agg'

// Legacy client-side hook: fetches /api/agg/<level> и авто-обновляет по
// интервалу. Оставлен для компонентов которые ещё не переехали на useAggEntry
// (единственный SSE-подписанный источник).
//
// НОВЫЕ компоненты: используйте `useAggEntry(key)` из ./useAggEntry.
// Он читает из aggStore, обновляется через SSE — polling'а нет вообще.
//
// Интервалы под cadence коллекторов (src/lib/collect, бывший aggregator):
// fast 5s / normal 15s / ipmi 30s / slow 5m.

const INTERVALS: Record<Exclude<Level, 'all'>, number> = {
  fast:   5_000,
  normal: 15_000,
  ipmi:   30_000,
  slow:   300_000,
}

export function useAgg(level: Exclude<Level, 'all'>) {
  const [snap, setSnap]  = useState<AggSnapshot | null>(null)
  const [err,  setErr]   = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      try {
        const res = await fetch(`/api/agg/${level}`, { cache: 'no-store' })
        if (!res.ok) throw new Error(`agg ${level}: HTTP ${res.status}`)
        const data = (await res.json()) as AggSnapshot
        if (!cancelled) { setSnap(data); setErr(null) }
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e))
      }
    }
    void tick()
    const id = setInterval(tick, INTERVALS[level])
    return () => { cancelled = true; clearInterval(id) }
  }, [level])

  return { snap, err }
}
