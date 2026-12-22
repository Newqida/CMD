'use client'

// Re-read something every `ms` while the page is visible: a background tab does not poll, and coming back
// to the tab reads at once, and a slow answer is waited for instead of being asked for again. `alive()` turns false after unmount or a deps change — check it before setState.
// An error thrown by load is swallowed here (the component shows its own error state): no unhandled rejections.
import { useEffect, type DependencyList } from 'react'

export function usePolling(load: (alive: () => boolean) => unknown, ms: number, deps: DependencyList): void {
  useEffect(() => {
    let dead = false
    let askedAt = 0   // 0 — nothing is under way
    const alive = () => !dead
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      // one that hangs is given up on after a while
      if (askedAt && Date.now() - askedAt < 20_000) return
      const mine = (askedAt = Date.now())
      Promise.resolve().then(() => load(alive)).catch(() => {}).finally(() => { if (askedAt === mine) askedAt = 0 })
    }
    tick()
    const id = setInterval(tick, ms)
    const onVisible = () => { if (document.visibilityState === 'visible') tick() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { dead = true; clearInterval(id); document.removeEventListener('visibilitychange', onVisible) }
    // the caller lists what load depends on, as with useEffect
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ms, ...deps])
}
