'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { AlertTriangle, Loader2, Check } from 'lucide-react'
import { useRouter } from 'next/navigation'

// An on/off switch for one setting behind a GET/POST {enabled} endpoint (demo mode, notifications,
// terminal for all users). refresh — re-run the server render after a change (sections that appear or hide).
interface Props {
  endpoint: string
  /** ui.* key of the accessible name */
  labelKey: 'toggleDemo' | 'toggleNotif' | 'toggleTerminal' | 'toggleMap'
  /** track colour when on */
  onClass?: string
  refresh?: boolean
}

export default function SettingToggle({ endpoint, labelKey, onClass = 'bg-accent/70', refresh = false }: Props) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedAt, setSavedAt] = useState<number | null>(null)

  useEffect(() => {
    let alive = true
    fetch(endpoint)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        const j = await r.json()
        if (alive) setEnabled(!!j.enabled)
      })
      .catch((e: Error) => { if (alive) setError(e.message) })   // unknown state: the switch stays disabled
    return () => { alive = false }
  }, [endpoint])

  useEffect(() => {
    if (!savedAt) return
    const t = setTimeout(() => setSavedAt(null), 2500)
    return () => clearTimeout(t)
  }, [savedAt])

  const toggle = async () => {
    if (enabled === null) return
    const next = !enabled
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(endpoint, {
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
        if (refresh) router.refresh()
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
        role="switch"
        aria-checked={!!enabled}
        onClick={toggle}
        disabled={busy || enabled === null}
        className={`relative w-14 h-7 rounded-full transition-colors disabled:opacity-50 overflow-hidden ${enabled ? onClass : 'bg-border'}`}
        aria-label={tu(labelKey)}
      >
        {/* knob 24px, 2px margin: on = 56 - 24 - 4 = 28px */}
        <span className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow-xs transition-transform ${enabled ? 'translate-x-7' : 'translate-x-0'}`} />
      </button>
      <div className="flex items-center gap-1 text-body h-4">
        {busy && <Loader2 size={12} className="animate-spin text-text-muted text-xs" />}
        {savedAt && !busy && <span className="text-accent flex items-center gap-1"><Check size={12} /> {tu('saved')}</span>}
        {error && <span className="text-red-400 flex items-center gap-1"><AlertTriangle size={12} /> {error}</span>}
      </div>
    </div>
  )
}
