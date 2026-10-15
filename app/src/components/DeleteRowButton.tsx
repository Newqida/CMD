'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'

// Универсальный inline Delete: hover-only кнопка в списке.
// Клик → confirm(label) → DELETE endpoint → router.refresh().
// Реиспользуется в /wiki, /scripts, и любых других SSR-списках.

export default function DeleteRowButton({
  endpoint,
  label,
}: {
  endpoint: string
  label:    string
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const onClick = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!confirm(`Delete "${label}"?`)) return
    setBusy(true); setErr(null)
    try {
      const res = await fetch(endpoint, { method: 'DELETE' })
      if (!res.ok) {
        const j = await res.json().catch(() => ({}))
        setErr(j.error ?? String(res.status))
        return
      }
      router.refresh()
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (err) {
    return <span className="text-red-400 text-[0.6875rem]" title={err}>err</span>
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="text-text-muted hover:text-red-400 transition-colors disabled:opacity-50 shrink-0"
      aria-label={`Delete ${label}`}
      title={`Delete "${label}"`}
    >
      <Trash2 size={12} />
    </button>
  )
}
