'use client'

// Re-read something every `ms` while the page is visible: a background tab does not poll, and coming back
// to the tab reads at once. `alive()` turns false after unmount or a deps change — check it before setState.
// An error thrown by load is swallowed here (the component shows its own error state): no unhandled rejections.
import { useEffect, type DependencyList } from 'react'

export function usePolling(load: (alive: () => boolean) => unknown, ms: number, deps: DependencyList): void {
  useEffect(() => {
    let dead = false
    const alive = () => !dead
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      Promise.resolve().then(() => load(alive)).catch(() => {})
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
