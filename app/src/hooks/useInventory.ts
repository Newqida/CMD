'use client'

import { moduleEnabled } from '@/lib/modules'
import { useEffect, useState } from 'react'
import type { Inventory } from '@/lib/inventory'
import { registerTemplates } from '@/lib/devices'

// Client hook — fetches /api/inventory once on mount and caches it in the module.
// The first component to mount starts the fetch; the others wait for it.
// While the inventory is not ready it returns null (components use
// their own fallbacks).

let cache: Inventory | null = null
let inFlight: Promise<Inventory | null> | null = null
const listeners: Array<(inv: Inventory | null) => void> = []

function notify(inv: Inventory | null) {
  // site device templates (data/templates) — known to the drawings before anyone renders with this inventory
  const extra = (inv as (Inventory & { siteTemplates?: unknown[] }) | null)?.siteTemplates
  if (Array.isArray(extra)) registerTemplates(extra)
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

/** Is a site module enabled (site.json → modules). Until the config is loaded it counts as enabled, so blocks do not flicker. */
export function useModules(): (name: string) => boolean {
  const inv = useInventory()
  // until the config has loaded nothing is hidden, so blocks do not flicker; after that the site decides
  return (name: string) => (inv ? moduleEnabled(inv.modules, name) : true)
}
