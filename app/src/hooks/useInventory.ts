'use client'

import { moduleEnabled } from '@/lib/modules'
import { useEffect, useState } from 'react'
import type { Inventory } from '@/lib/inventory'
import { syncSiteTemplates } from '@/lib/devices'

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
  if (Array.isArray(extra)) syncSiteTemplates(extra)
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

/** Reads /api/inventory again and hands the drawings the site templates as they are now. The template editor
 *  calls it after a save or a reset: the cache above is filled once per page, so without this the gallery and the
 *  editor would go on drawing the layout the page started with and the save would look like it did nothing. */
export async function refreshInventory(): Promise<Inventory | null> {
  cache = null
  inFlight = null
  return fetchOnce()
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

/**
 * Is a site module enabled (site.json → modules).
 *
 * `initial` is what the server already knew when it rendered the page. Pass it wherever a module decides
 * whether something is *there at all* — the menu above all — because without it the first paint shows every
 * module and the disabled ones vanish a second later, which reads as the interface losing items while you
 * look at it. Inside a block that is already on the page, leaving it out is right: a block that is not yet
 * sure counts as enabled and does not flicker into existence.
 */
export function useModules(initial?: Record<string, boolean> | null): (name: string) => boolean {
  const inv = useInventory()
  return (name: string) => {
    if (inv) return moduleEnabled(inv.modules, name)
    if (initial) return moduleEnabled(initial, name)
    return true
  }
}
