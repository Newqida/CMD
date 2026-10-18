'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { useTranslations } from 'next-intl'

// A generic inline Delete: a hover-only button in a list.
// Click → confirm(label) → DELETE endpoint → router.refresh().
// Reused in /wiki, /scripts and any other SSR lists.

export default function DeleteRowButton({
  endpoint,
  label,
}: {
  endpoint: string
  label:    string
}) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const onClick = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!confirm(tu('msg.deleteConfirm', { label }))) return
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
    return <span className="text-red-400 text-body" title={err}>err</span>
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="text-text-muted hover:text-red-400 transition-colors disabled:opacity-50 shrink-0 text-xs"
      aria-label={`Delete ${label}`}
      title={`Delete "${label}"`}
    >
      <Trash2 size={12} />
    </button>
  )
}
