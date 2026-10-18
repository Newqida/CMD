'use client'

// Silence an active alert for a chosen time (Events → Alerts).

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { VolumeX, X } from 'lucide-react'
import type { AmAlert } from '@/lib/alertmanager'
import Modal from '@/components/Modal'

export type Duration       = '1h'  | '4h' | '1d' | '1w'

export default function SilenceModal({
  alert, onClose, onCreated,
}: { alert: AmAlert; onClose: () => void; onCreated: () => void }) {
  const t = useTranslations('alerts.modal')
  const tc = useTranslations('ui')
  const [duration, setDuration] = useState<Duration>('1h')
  const [comment, setComment]   = useState('')
  const [busy, setBusy]         = useState(false)
  const [error, setError]       = useState<string | null>(null)

  // Default matcher: alertname + instance (if present).
  const matchers = [
    { name: 'alertname', value: alert.labels.alertname, isRegex: false, isEqual: true },
    ...(alert.labels.instance
      ? [{ name: 'instance', value: alert.labels.instance, isRegex: false, isEqual: true }]
      : []),
  ]

  const submit = async () => {
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/alerts/silence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchers, duration, comment }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        throw new Error(j.error ?? `HTTP ${r.status}`)
      }
      onCreated()
    } catch (e) {
      setError(String(e))
      setBusy(false)
    }
  }

  return (
    <Modal onClose={onClose} label={t('title')} className="bg-surface border border-border rounded-lg max-w-md w-full">
        <header className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary flex items-center gap-2 text-sm font-medium uppercase tracking-wide">
            <VolumeX size={14} className="text-amber-400" /> {t('title')}
          </h2>
          <button aria-label={tc('close')} onClick={onClose} className="text-text-muted hover:text-text-primary text-xs"><X size={16} /></button>
        </header>
        <div className="p-4 space-y-4">
          <div>
            <div className="text-xs text-text-muted mb-1.5">{t('matchers')}</div>
            <div className="flex flex-wrap gap-1.5">
              {matchers.map((m, i) => (
                <code key={i} className="text-body text-text-primary bg-background px-2 py-1 rounded border border-border">
                  {`${m.name}="${m.value}"`}
                </code>
              ))}
            </div>
          </div>

          <div>
            <div className="text-xs text-text-muted mb-1.5">{t('duration')}</div>
            <div className="flex gap-1.5">
              {(['1h', '4h', '1d', '1w'] as Duration[]).map(d => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDuration(d)}
                  className={`px-3 py-1.5 rounded text-body border transition-colors ${
                    duration === d
                      ? 'bg-accent/20 text-accent border-accent/40'
                      : 'border-border text-text-muted hover:text-text-primary'
                  }`}
                >{d}</button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs text-text-muted mb-1.5 block">{t('commentLabel')}</label>
            <input
              type="text"
              value={comment}
              onChange={e => setComment(e.target.value)}
              placeholder={t('commentPlaceholder')}
              className="w-full bg-background border border-border rounded px-2 py-1.5 text-body text-text-primary"
            />
          </div>

          {error && <div className="text-body text-red-400">{error}</div>}
        </div>
        <footer className="px-4 py-3 border-t border-border flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="px-3 py-1.5 text-xs rounded border border-border text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
          >{t('cancel')}</button>
          <button
            type="button"
            onClick={submit}
            disabled={busy}
            className="px-3 py-1.5 text-body rounded border border-accent/40 bg-accent/20 text-accent hover:bg-accent/30 transition-colors disabled:opacity-70 flex items-center gap-1.5"
          >
            {busy ? t('submitting') : t('submit')}
          </button>
        </footer>
      </Modal>
  )
}
