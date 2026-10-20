'use client'

// Import into the registry: a CSV file (the export's columns; editors) or NetBox, read-only (admins; the token
// is used for this run only).
import { useRef, useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import { Upload } from 'lucide-react'
import Modal from '@/components/Modal'
import { call } from '@/components/registry/api'

const BTN = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-sm border border-border text-xs text-text-muted hover:text-text-primary hover:border-accent/40 transition-colors'
const INPUT = 'w-full bg-background border border-border rounded-sm px-2.5 py-1.5 text-body text-text-primary mt-1'

interface Result { created: number; updated: number; errors?: string[]; skipped?: string[] }

export default function RegistryImport({ isAdmin, onDone, onMessage }: { isAdmin: boolean; onDone: () => void; onMessage: (m: string) => void }) {
  const t = useTranslations('registry')
  const file = useRef<HTMLInputElement>(null)
  const [nb, setNb] = useState<{ url: string; token: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const report = (r: { ok: true; data: Result } | { ok: false; error: string }) => {
    if (!r.ok) { onMessage(t('failed', { e: r.error })); return }
    const extra = [...(r.data.errors ?? []), ...(r.data.skipped ?? [])]
    onMessage(`${t('importDone', { n: r.data.created + r.data.updated })}${extra.length ? ` · ${extra.slice(0, 5).join('; ')}` : ''}`)
    onDone()
  }

  async function csv(f: File) {
    setBusy(true)
    try {
      const res = await fetch('/api/registry/import/csv', { method: 'POST', headers: { 'Content-Type': 'text/csv' }, body: await f.text() })
      const j = (await res.json().catch(() => ({}))) as Result & { error?: string }
      report(res.ok ? { ok: true, data: j } : { ok: false, error: j.error ?? `HTTP ${res.status}` })
    } finally { setBusy(false); if (file.current) file.current.value = '' }
  }

  async function netbox(e: FormEvent) {
    e.preventDefault()
    if (!nb) return
    setBusy(true)
    const r = await call<Result>('POST', '/api/registry/import/netbox', nb)
    setBusy(false)
    report(r)
    if (r.ok) setNb(null)
  }

  return (
    <>
      <input ref={file} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void csv(f) }} />
      <button disabled={busy} onClick={() => file.current?.click()} className={BTN}><Upload size={14} /> {busy ? t('importing') : t('importCsv')}</button>
      {isAdmin && <button disabled={busy} onClick={() => setNb({ url: '', token: '' })} className={BTN}>{t('importNetbox')}</button>}
      {nb && (
        <Modal onClose={busy ? undefined : () => setNb(null)} label={t('importNetbox')} className="w-full max-w-md bg-surface border border-border rounded-lg p-4 sm:p-5">
          <form onSubmit={netbox} className="space-y-3">
            <h2 className="text-text-primary text-base font-medium">{t('importNetbox')}</h2>
            <label className="block text-xs text-text-muted">{t('netboxUrl')}
              <input value={nb.url} onChange={(e) => setNb({ ...nb, url: e.target.value })} placeholder="https://netbox.example.com" className={INPUT} required />
            </label>
            <label className="block text-xs text-text-muted">{t('netboxToken')}
              <input type="password" value={nb.token} onChange={(e) => setNb({ ...nb, token: e.target.value })} autoComplete="off" className={`${INPUT} font-mono`} required />
            </label>
            <div className="flex gap-2 justify-end">
              <button type="button" disabled={busy} onClick={() => setNb(null)} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded-sm hover:text-text-primary">{t('cancel')}</button>
              <button type="submit" disabled={busy} className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 disabled:opacity-50">{busy ? t('importing') : t('importNetbox')}</button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}
