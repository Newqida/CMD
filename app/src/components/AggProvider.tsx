'use client'

// The single SSE client for the whole app.
// Holds an EventSource on /api/agg/stream, unpacks init + change,
// puts them into aggStore. On a drop it reconnects with backoff.
//
// Fallback polling — if 3 SSE attempts in a row failed OR no new event
// arrived for > 60s, poll /api/agg/all every 15s.

import { useEffect } from 'react'
import { setEntries, patchEntry, setConnected, getSnapshot } from '@/lib/aggStore'
import type { AggSnapshot } from '@/lib/agg'

const RECONNECT_MIN_MS   = 2_000
const RECONNECT_MAX_MS   = 30_000
const STALE_STREAM_MS    = 60_000     // no events for longer — treat as dropped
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
        // EventSource reconnects by itself, but for a backoff we close and
        // reopen it by hand. The native retry is 3s, too short for our scheme.
        setConnected(false, 'sse error')
        es?.close()
        es = null
        scheduleReconnect()
      })
    }

    function scheduleReconnect() {
      if (closed) return
      if (reconnectTimer) return
      // if the backoff hit the ceiling — enable polling until recovery
      if (backoff >= 10_000) startPolling()
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null
        backoff = Math.min(backoff * 2, RECONNECT_MAX_MS)
        connect()
      }, backoff)
    }

    // Sanity: if the stream is alive over TCP but no events arrived for a long time — force
    // a reconnect. This catches stuck proxies (nginx buffering SSE).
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
