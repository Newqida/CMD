'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Check } from 'lucide-react'
import { useRouter } from 'next/navigation'

// Toggle for the settings.notifications AppSetting. Mirrors the DemoModeToggle pattern.
// After a change — router.refresh() so the SSR render of /settings re-runs
// and NotificationsSection appears/disappears.

export default function NotificationsEnabledToggle() {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)

  useEffect(() => {
    fetch('/api/settings/notifications-enabled')
      .then(r => r.json())
      .then(j => setEnabled(!!j.enabled))
      .catch(() => setEnabled(false))
  }, [])

  const toggle = async () => {
    if (enabled === null) return
    const next = !enabled
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/settings/notifications-enabled', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(j.error ?? res.statusText)
      } else {
        setEnabled(next)
        setSavedAt(Date.now())
        setTimeout(() => setSavedAt(null), 2500)
        router.refresh()
      }
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={toggle}
        disabled={busy || enabled === null}
        className={`relative w-14 h-7 rounded-full transition-colors disabled:opacity-50 overflow-hidden ${
          enabled ? 'bg-accent/70' : 'bg-border'
        }`}
        aria-label={tu('toggleNotif')}
      >
        <span
          className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-sm transition-transform ${
            enabled ? 'translate-x-7' : 'translate-x-0'
          }`}
        />
      </button>
      <div className="flex items-center gap-1 text-body h-4">
        {busy && <Loader2 size={11} className="animate-spin text-text-muted text-xs" />}
        {savedAt && !busy && <span className="text-accent flex items-center gap-1"><Check size={10} /> saved</span>}
        {error && <span className="text-red-400 flex items-center gap-1"><AlertTriangle size={10} /> {error}</span>}
      </div>
    </div>
  )
}
