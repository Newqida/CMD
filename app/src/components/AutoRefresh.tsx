'use client'

// Server-rendered pages (CT/VM lists, counters, tables) do not refresh by themselves.
// Every 30 seconds we ask Next to re-read the server data of the current page; the state
// of client components (open tabs, filters, inputs) is kept.

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'

const REFRESH_MS = 30_000
// the user is typing here or holds a live connection — leave it alone
const SKIP = ['/terminal', '/wiki', '/docs', '/scripts']

export default function AutoRefresh() {
  const router = useRouter()
  const path = usePathname()
  useEffect(() => {
    if (SKIP.some(p => path === p || path.startsWith(`${p}/`))) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh()
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [router, path])
  return null
}
