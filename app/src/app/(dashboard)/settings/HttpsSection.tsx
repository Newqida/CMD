'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Download, ShieldCheck, ShieldAlert } from 'lucide-react'
import { useMounted } from '@/lib/useMounted'
import type { OwnCertProblem, WebTlsStatus } from '@/lib/webTls'

// Settings → System → HTTPS: which certificate the site shows, the file that makes a browser trust it, and a
// certificate from elsewhere (lib/webTls.ts).

type Problem = OwnCertProblem | 'needs-https' | 'not-stored'
const PROBLEMS: readonly Problem[] = ['bad-name', 'name-is-address', 'no-certificate', 'no-key', 'key-encrypted', 'key-mismatch',
  'weak-key', 'expired', 'not-yet-valid', 'wrong-name', 'broken-chain', 'needs-https', 'not-stored']
const SYSTEMS = ['windows', 'macos', 'linux', 'firefox', 'phone'] as const
const SOON_DAYS = 30
const INPUT = 'w-full bg-background border border-border rounded-sm px-2 py-1 text-body text-text-primary'
const BTN = 'text-body px-3 py-1 rounded-sm border border-accent/40 text-accent hover:bg-accent/10 disabled:opacity-50 transition'

export default function HttpsSection({ initial, host, port, canEdit }: { initial: WebTlsStatus; host: string; port: string; canEdit: boolean }) {
  const t = useTranslations('settings.https')
  const mounted = useMounted()
  const [st, setSt] = useState(initial)
  const [name, setName] = useState('')
  const [cert, setCert] = useState<File | null>(null)
  const [key, setKey] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)

  const secure = mounted && window.location.protocol === 'https:'
  const day = (iso: string) => (mounted ? new Date(iso).toLocaleDateString() : iso.slice(0, 10))
  const url = (h: string) => `https://${h}:${port}`

  async function upload(e: React.FormEvent) {
    e.preventDefault()
    if (!cert) { setError(t('problem.no-certificate')); return }
    setBusy(true); setError(null); setDone(null)
    try {
      const r = await fetch('/api/https/certificate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, certificate: await cert.text(), key: key ? await key.text() : '' }),
      })
      const j = await r.json().catch(() => ({})) as WebTlsStatus & { problem?: Problem; incomplete?: boolean }
      if (!r.ok) { setError(j.problem && PROBLEMS.includes(j.problem) ? t(`problem.${j.problem}`) : t('failed', { code: r.status })); return }
      setSt(j)
      setDone(j.incomplete ? t('savedIncomplete') : t('saved'))
    } catch {
      setError(t('failed', { code: '—' }))
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if (!confirm(t('removeConfirm'))) return
    setBusy(true); setError(null); setDone(null)
    try {
      const r = await fetch('/api/https/certificate', { method: 'DELETE' })
      if (r.ok) setSt(await r.json() as WebTlsStatus)
      else setError(t('failed', { code: r.status }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="settings-card bg-surface border border-border rounded-xl divide-y divide-border/60">
      <div className="px-4 py-3 space-y-1">
        <h2 className="text-text-primary text-sm font-medium flex items-center gap-1.5">
          {st.serving ? <ShieldCheck size={15} className="text-accent" aria-hidden /> : <ShieldAlert size={15} className="text-amber-400" aria-hidden />}
          HTTPS
        </h2>
        <p className="text-xs text-text-muted">{t(st.serving ? 'on' : secure ? 'proxy' : 'off')}</p>
        {st.serving && !secure && mounted && <a href={`${url(host)}/settings?tab=system`} className="text-xs text-accent hover:underline">{t('open', { url: url(host) })}</a>}
      </div>

      {st.hub && (
        <div className="px-4 py-3 space-y-2 text-xs">
          <p className="text-body text-text-primary">{t('hubCert')}</p>
          <p className="text-text-muted">{t('hubCertHint', { date: day(st.hub.notAfter) })}</p>
          <p className="font-mono text-text-muted break-all">{st.hub.names.join(', ')}</p>
          <div className="pt-1 space-y-2">
            <a href="/api/https/ca" download className={`${BTN} inline-flex items-center gap-1.5`}><Download size={14} aria-hidden />{t('download')}</a>
            <p className="text-text-muted">{t('downloadHint')}</p>
            <details className="text-text-muted">
              <summary className="cursor-pointer text-text-primary">{t('howTo')}</summary>
              <dl className="mt-2 space-y-2">
                {SYSTEMS.map((s) => (
                  <div key={s}><dt className="text-text-primary">{t(`trust.${s}.name`)}</dt><dd>{t(`trust.${s}.steps`)}</dd></div>
                ))}
              </dl>
            </details>
            {st.caFingerprint && <p className="text-text-muted break-all">SHA-256: <span className="font-mono">{st.caFingerprint}</span></p>}
          </div>
        </div>
      )}

      {canEdit && st.hub && (
        <div className="px-4 py-3 space-y-3 text-xs">
          <div>
            <p className="text-body text-text-primary">{t('own')}</p>
            <p className="text-text-muted">{t('ownHint')}</p>
          </div>
          {st.own && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2">
              <div className="min-w-0">
                <a href={url(st.own.host)} className="font-mono text-accent hover:underline break-all">{url(st.own.host)}</a>
                <p className={st.own.daysLeft <= SOON_DAYS ? 'text-amber-400' : 'text-text-muted'}>
                  {st.own.issuer} · {st.own.daysLeft < 0 ? t('ended', { date: day(st.own.notAfter) }) : t('until', { date: day(st.own.notAfter), days: st.own.daysLeft })}
                </p>
              </div>
              <button type="button" onClick={() => void remove()} disabled={busy} className="text-text-muted hover:text-red-400">{t('remove')}</button>
            </div>
          )}
          {secure ? (
            <form onSubmit={(e) => void upload(e)} className="grid gap-2 sm:grid-cols-3">
              <label className="space-y-1 text-text-muted"><span>{t('name')}</span>
                <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="cmd.example.com" maxLength={253} className={INPUT} /></label>
              <label className="space-y-1 text-text-muted"><span>{t('certFile')}</span>
                <input required type="file" accept=".pem,.crt,.cer" onChange={(e) => setCert(e.target.files?.[0] ?? null)} className={INPUT} /></label>
              <label className="space-y-1 text-text-muted"><span>{t('keyFile')}</span>
                <input type="file" accept=".pem,.key" onChange={(e) => setKey(e.target.files?.[0] ?? null)} className={INPUT} /></label>
              <div className="sm:col-span-3 flex flex-wrap items-center gap-3">
                <button type="submit" disabled={busy} className={BTN}>{t(st.own ? 'replace' : 'upload')}</button>
                {error && <p role="alert" className="text-red-400">{error}</p>}
                {done && <p role="status" className="text-accent">{done}</p>}
              </div>
            </form>
          ) : <p className="text-amber-400">{t('problem.needs-https')}</p>}
        </div>
      )}
    </section>
  )
}
