import { NextResponse } from 'next/server'
import { loadInventory } from '@/lib/inventory'
import { siteTemplates } from '@/lib/siteTemplates'
import { requireReader } from '@/lib/auth'
import { hasCredentials } from '@/lib/proxmox'

// Reads inventory.json. The proxy (src/proxy.ts) requires a session (or demo mode), so the answer is private:
// the browser may keep it briefly, shared caches must not.

export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireReader()
  if (denied) return denied
  const inv = loadInventory()
  // the site's own device templates travel with the inventory, so the browser knows them too
  // whether this site reads a virtualisation platform of its own decides what the first screen is,
  // so the menu has to know it too
  return NextResponse.json({ ...inv, siteTemplates: siteTemplates(), platform: hasCredentials() }, {
    headers: { 'Cache-Control': 'private, max-age=30' },
  })
}
