'use client'

// True after hydration, false on the server and during the first client render — for UI that depends on
// browser-only state (theme, localStorage). Without an effect that sets state.
import { useSyncExternalStore } from 'react'

const noop = () => () => {}

export function useMounted(): boolean {
  return useSyncExternalStore(noop, () => true, () => false)
}
