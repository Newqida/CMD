'use client'

import { useEffect, useState } from 'react'
import type { Inventory } from '@/lib/inventory'

// Клиентский хук — тянет /api/inventory один раз при mount, кэширует в модуле.
// Первый компонент, который смонтируется, инициирует fetch; остальные ждут его.
// Если inventory ещё не готов — возвращаем null (компоненты используют
// свои fallback константы). Sprint 3 vision — постепенно убрать все хардкоды.

let cache: Inventory | null = null
let inFlight: Promise<Inventory | null> | null = null
const listeners: Array<(inv: Inventory | null) => void> = []

function notify(inv: Inventory | null) {
  cache = inv
  for (const l of listeners) l(inv)
}

async function fetchOnce(): Promise<Inventory | null> {
  if (cache) return cache
  if (inFlight) return inFlight
  inFlight = fetch('/api/inventory', { cache: 'no-store' })
    .then(r => r.ok ? r.json() as Promise<Inventory> : null)
    .then(inv => { notify(inv); inFlight = null; return inv })
    .catch(() => { inFlight = null; return null })
  return inFlight
}

export function useInventory(): Inventory | null {
  const [inv, setInv] = useState<Inventory | null>(cache)
  useEffect(() => {
    listeners.push(setInv)
    if (!cache) fetchOnce()
    return () => {
      const i = listeners.indexOf(setInv)
      if (i >= 0) listeners.splice(i, 1)
    }
  }, [])
  return inv
}

/** Включён ли модуль площадки (site.json → modules). Пока конфиг не загружен — считаем включённым, чтобы блоки не мигали. */
export function useModules(): (name: string) => boolean {
  const inv = useInventory()
  return (name: string) => inv?.modules?.[name] !== false
}
