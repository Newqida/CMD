'use client'

// One shared 1-second clock for everything that shows "updated N s ago". A single interval runs only while
// something is subscribed; components that do not show an age do not re-render every second.
import { useSyncExternalStore } from 'react'

let now = Date.now()
let timer: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

function subscribe(l: () => void): () => void {
  listeners.add(l)
  if (!timer) timer = setInterval(() => { now = Date.now(); listeners.forEach((f) => f()) }, 1000)
  return () => {
    listeners.delete(l)
    if (listeners.size === 0 && timer) { clearInterval(timer); timer = null }
  }
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => 0)
}
