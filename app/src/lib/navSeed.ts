// What the menu needs to draw its first frame correctly.
//
// The nav is a client component — it has to be, the current page decides what is highlighted — but which
// items exist is the site's business, and the server knows that before the page is sent. Without this seed
// the first paint shows every module and the disabled ones disappear once /api/inventory answers, which
// looks like the interface losing items while you watch it.

import { loadInventory } from './inventory'

export interface NavSeed {
  /** site.json → modules, as the server read it */
  initialModules: Record<string, boolean>
  /** what this installation is called, so the logo does not fill in a moment later */
  initialName: string
  /** does the site read a platform of its own (Proxmox) */
  initialPlatform: boolean
}

export function navSeed(): NavSeed {
  const inv = loadInventory()
  return {
    initialModules: inv.modules ?? {},
    initialName: inv.host.displayName?.trim() || inv.host.name?.trim() || '',
    initialPlatform: inv.platform === true,
  }
}
