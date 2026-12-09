'use client'
// Remembers the page each user was on and, when a new tab opens on the home page, goes back there.
// Only the first load of a tab is redirected, so clicking "home" later works as usual.
//
// Two places keep it: this browser (instant, so the jump has no flash) and the person's own settings on the
// server (so the page follows them to another browser or machine). The browser wins when both have one.
import { useEffect } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useSession } from 'next-auth/react'

const KEY = (user: string) => `cmd:last-page:${user}`
const STARTED = 'cmd:tab-started'

export default function LastPage() {
  const path = usePathname()
  const query = useSearchParams().toString()
  const router = useRouter()
  const user = useSession().data?.user?.name

  useEffect(() => {
    if (!user) return
    try {
      const first = !sessionStorage.getItem(STARTED)
      sessionStorage.setItem(STARTED, '1')
      const saved = localStorage.getItem(KEY(user))
      if (first && path === '/' && !query && saved && saved !== '/') { router.replace(saved); return }
      const here = query ? `${path}?${query}` : path
      localStorage.setItem(KEY(user), here)
      if (first && path === '/' && !query && !saved) {
        // a browser that has never been here: ask the person's own settings where they left off
        fetch('/api/settings/last-page')
          .then((r) => (r.ok ? r.json() : null))
          .then((j: { path?: string } | null) => {
            const to = j?.path
            if (to && to.startsWith('/') && !to.startsWith('//') && to !== '/') router.replace(to)
          })
          .catch(() => {})
        return
      }
      void fetch('/api/settings/last-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: here }),
      }).catch(() => {})
    } catch { /* storage blocked: nothing to remember */ }
  }, [user, path, query, router])
  return null
}
