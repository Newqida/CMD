'use client'

// Единственный клиент aggregator SSE на всё приложение.
// Держит EventSource на /api/agg/stream, распаковывает init + change,
// подкладывает в aggStore. При обрыве — переподключается с backoff.
//
// Fallback polling — если 3 попытки SSE подряд провалились ИЛИ SSE не
// прилетело новое событие за > 60s, начинаем poll'ить /api/agg/all каждые 15s.

import { useEffect } from 'react'
import { setEntries, patchEntry, setConnected, getSnapshot } from '@/lib/aggStore'
import type { AggSnapshot } from '@/lib/agg'

const RECONNECT_MIN_MS   = 2_000
const RECONNECT_MAX_MS   = 30_000
const STALE_STREAM_MS    = 60_000     // нет events дольше — считаем оборванным
const FALLBACK_POLL_MS   = 15_000

export default function AggProvider() {
  useEffect(() => {
    let es: EventSource | null = null
    let closed = false
    let backoff = RECONNECT_MIN_MS
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let stallCheck: ReturnType<typeof setInterval> | null = null
    let pollTimer: ReturnType<typeof setInterval> | null = null
    let pollActive = false

    async function pollOnce() {
      try {
        const r = await fetch('/api/agg/all', { cache: 'no-store' })
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const snap = (await r.json()) as AggSnapshot
        setEntries(snap.entries)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        setConnected(false, msg)
      }
    }

    function startPolling() {
      if (pollActive) return
      pollActive = true
      void pollOnce()
      pollTimer = setInterval(() => { void pollOnce() }, FALLBACK_POLL_MS)
    }

    function stopPolling() {
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      pollActive = false
    }

    function connect() {
      if (closed) return
      try {
        es = new EventSource('/api/agg/stream')
      } catch (err) {
        setConnected(false, err instanceof Error ? err.message : String(err))
        scheduleReconnect()
        return
      }

      es.addEventListener('open', () => {
        setConnected(true)
        backoff = RECONNECT_MIN_MS
        stopPolling()
      })

      es.addEventListener('init', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data) as {
            entries: AggSnapshot['entries']
          }
          setEntries(payload.entries)
        } catch { /* ignore malformed */ }
      })

      es.addEventListener('change', (e) => {
        try {
          const payload = JSON.parse((e as MessageEvent).data) as {
            key: string
            entry: { ts: string; stale: boolean; data: unknown }
          }
          patchEntry(payload.key, payload.entry)
        } catch { /* ignore malformed */ }
      })

      es.addEventListener('error', () => {
        // EventSource переподключается сам, но если хочется backoff — закроем и
        // откроем вручную. Native retry — 3с, нам этого мало под нашу схему.
        setConnected(false, 'sse error')
        es?.close()
        es = null
        scheduleReconnect()
      })
    }

    function scheduleReconnect() {
      if (closed) return
      if (reconnectTimer) return
      // если backoff вылез в верх — включаем polling до восстановления
      if (backoff >= 10_000) startPolling()
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        backoff = Math.min(backoff * 2, RECONNECT_MAX_MS)
        connect()
      }, backoff)
    }

    // Sanity: если поток жив по TCP, но события давно не приходили — форс
    // reconnect. Это ловит зависшие прокси (nginx кеширует SSE).
    stallCheck = setInterval(() => {
      const st = getSnapshot()
      if (!st.connected) return
      const now = Date.now()
      if (st.lastEventAt && now - st.lastEventAt > STALE_STREAM_MS) {
        setConnected(false, 'stream stalled')
        es?.close()
        es = null
        scheduleReconnect()
      }
    }, 10_000)

    connect()

    return () => {
      closed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      if (stallCheck) clearInterval(stallCheck)
      stopPolling()
      es?.close()
    }
  }, [])

  return null
}
