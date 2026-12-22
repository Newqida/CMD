'use client'

// Client side of the registry API: lists with reload, and one call helper that turns an error answer into text.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Entity } from '@/lib/registry/fields'

export async function call<T = unknown>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, body?: unknown): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
    const j = (await r.json().catch(() => ({}))) as { error?: string }
    return r.ok ? { ok: true, data: j as T } : { ok: false, error: j.error ?? `HTTP ${r.status}` }
  } catch (e) {
    return { ok: false, error: (e as Error).message }
  }
}

/** GET a JSON url, again on reload(); null while loading */
export function useJson<T>(url: string | null): { data: T | null; error: string | null; reload: () => void } {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  // a slow answer is still shown when the next question is already out, unless a newer one came first
  const at = useRef({ url: null as string | null, shown: -1 })
  useEffect(() => {
    if (!url) return
    if (at.current.url !== url) at.current = { url, shown: -1 }
    const mine = at.current
    fetch(url, { cache: 'no-store' })
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`))))
      .then((j) => { if (at.current === mine && tick > mine.shown) { mine.shown = tick; setData(j as T); setError(null) } })
      .catch((e: Error) => { if (at.current === mine && tick > mine.shown) setError(e.message) })
  }, [url, tick])
  const reload = useCallback(() => setTick((n) => n + 1), [])
  return { data, error, reload }
}

export const listUrl = (e: Entity, q: Record<string, number | undefined> = {}) => {
  const p = Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).join('&')
  return `/api/registry/${e}${p ? `?${p}` : ''}`
}

// row shapes the views use (as the API returns them)
export interface LocationRow { id: number; name: string; slug: string; kind: string; parentId: number | null; address: string | null; notes: string | null }
export interface RackRow { id: number; name: string; locationId: number; heightU: number; notes: string | null; _count: { devices: number } }
export interface DeviceRow {
  id: number; slug: string; name: string; role: string; status: string; templateId: string | null; manufacturer: string | null; model: string | null
  serial: string | null; assetTag: string | null; locationId: number | null; rackId: number | null; positionU: number | null; rackMm?: number | null; face: string | null
  monitored: boolean; notes: string | null; tags: string[]; _count?: { interfaces: number; components: number }
}
export interface InterfaceRow { id: number; deviceId: number; name: string; systemName: string | null; kind: string; mac: string | null; ips: string[]; vlan: number | null }
