'use client'

// Server-rendered pages (CT/VM lists, counters, tables) do not refresh by themselves.
// Every 5 seconds (and not before the last answer is in) we ask Next to re-read the server data of the current page; the state
// of client components (open tabs, filters, inputs) is kept.

import { useEffect, useRef, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'

const REFRESH_MS = 5_000
// the user is typing here or holds a live connection — leave it alone
const SKIP = ['/terminal', '/wiki', '/docs', '/scripts']

export default function AutoRefresh() {
  const router = useRouter()
  const path = usePathname()
  const [pending, start] = useTransition()
  const busy = useRef(false)
  useEffect(() => { busy.current = pending }, [pending])
  useEffect(() => {
    if (SKIP.some(p => path === p || path.startsWith(`${p}/`))) return
    const id = setInterval(() => {
      if (document.visibilityState === 'visible' && !busy.current) start(() => router.refresh())
    }, REFRESH_MS)
    return () => clearInterval(id)
  }, [router, path])
  return null
}
