'use client'
// Remembers the page each user was on (per browser) and, when a new tab opens on the home page,
// goes back there. Only the first load of a tab is redirected, so clicking "home" later works as usual.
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
      localStorage.setItem(KEY(user), query ? `${path}?${query}` : path)
    } catch { /* storage blocked: nothing to remember */ }
  }, [user, path, query, router])
  return null
}
