'use client'

// Web terminal machines and the session log (admin only). List and add — /api/terminal/hosts.
// A new machine starts working in the terminal within 30 seconds: the bridge re-reads the list itself.

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Monitor, Plus, Trash2, History } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import FieldLabel from '@/components/FieldLabel'

interface Host { id: number | null; alias: string; host: string; port: number; user: string; keyFile: string | null; note: string | null; source: 'env' | 'db' }
interface Sess { id: number; username: string; alias: string; target: string; startedAt: string; endedAt: string | null }
const EMPTY = { alias: '', host: '', port: '22', user: 'root', keyFile: '', note: '' }

export default function HostsManager() {
  const t = useTranslations('ui.term')
  const tu = useTranslations('ui')
  const router = useRouter()
  const [hosts, setHosts] = useState<Host[]>([])
  const [sessions, setSessions] = useState<Sess[]>([])
  const [form, setForm] = useState<typeof EMPTY | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = () => fetch('/api/terminal/hosts', { cache: 'no-store' }).then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then(d => { setHosts(d.hosts); setSessions(d.sessions) }).catch(e => setErr(e instanceof Error ? e.message : String(e)))
  useEffect(() => { void load() }, [])

  const call = async (url: string, init: RequestInit) => {
    setBusy(true); setErr(null)
    try {
      const res = await fetch(url, init)
      if (!res.ok) { setErr((await res.json().catch(() => ({}))).error ?? `HTTP ${res.status}`); return false }
      await load(); router.refresh(); return true
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); return false } finally { setBusy(false) }
  }
  const add = async (e: React.FormEvent) => {
    e.preventDefault()
    if (form && await call('/api/terminal/hosts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) })) setForm(null)
  }
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) => setForm(f => (f ? { ...f, [k]: e.target.value } : f))
  const time = (s: string) => new Date(s).toLocaleString()
  const mins = (a: string, b: string | null) => (b ? `${Math.max(1, Math.round((+new Date(b) - +new Date(a)) / 60000))} ${t('min')}` : t('open'))

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <Monitor size={16} className="ic-compute" />
          <h2 className="text-text-primary text-body font-medium">{t('hosts')}</h2>
          <InfoHint text={t('hostsHint')} />
          {!form && <button type="button" onClick={() => { setErr(null); setForm({ ...EMPTY }) }} className="ml-auto flex items-center gap-1 rounded-sm border border-accent/30 bg-accent/10 px-2.5 py-1 text-body text-accent hover:bg-accent/20"><Plus size={12} /> {t('add')}</button>}
        </div>
        {form && (
          <form onSubmit={add} className="mb-3 rounded-lg border border-border/60 bg-background/30 p-3">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="block"><FieldLabel label={t('alias')} hint={t('h.alias')} required /><input className="input-field font-mono" value={form.alias} onChange={set('alias')} placeholder="pve" required autoFocus /></label>
              <label className="block"><FieldLabel label={t('address')} hint={t('h.address')} required /><input className="input-field font-mono" value={form.host} onChange={set('host')} placeholder="10.0.0.8" required /></label>
              <label className="block"><FieldLabel label={t('port')} hint={t('h.port')} /><input className="input-field font-mono" type="number" min={1} max={65535} value={form.port} onChange={set('port')} /></label>
              <label className="block"><FieldLabel label={t('user')} hint={t('h.user')} /><input className="input-field font-mono" value={form.user} onChange={set('user')} /></label>
              <label className="block col-span-2 sm:col-span-2"><FieldLabel label={t('key')} hint={t('h.key')} /><input className="input-field font-mono" value={form.keyFile} onChange={set('keyFile')} placeholder="id_ed25519_pve" /></label>
              <label className="block col-span-2 sm:col-span-2"><FieldLabel label={t('note')} hint={t('h.note')} /><input className="input-field" value={form.note} onChange={set('note')} placeholder={t('ph.note')} maxLength={200} /></label>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <button type="submit" disabled={busy} className="rounded-sm border border-accent/30 bg-accent/10 px-3 py-1.5 text-body text-accent hover:bg-accent/20 disabled:opacity-50">{busy ? tu('saving') : tu('save')}</button>
              <button type="button" onClick={() => setForm(null)} className="rounded-sm border border-border px-3 py-1.5 text-body text-text-muted hover:text-text-primary">{tu('cancel')}</button>
            </div>
          </form>
        )}
        {err && <div className="mb-2 text-body text-red-400">{err}</div>}
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead><tr className="text-text-muted text-xs border-b border-border/60">
              {(['alias', 'address', 'user', 'key', 'source', 'note'] as const).map(k => <th key={k} className="text-left font-medium py-1.5 pr-3">{t(k)}</th>)}<th />
            </tr></thead>
            <tbody>
              {hosts.map(h => (
                <tr key={h.alias} className="border-b border-border/30">
                  <td className="py-1.5 pr-3 font-mono text-text-primary">{h.alias}</td>
                  <td className="py-1.5 pr-3 font-mono text-text-muted text-xs">{h.host}:{h.port}</td>
                  <td className="py-1.5 pr-3 font-mono text-text-muted text-xs">{h.user}</td>
                  <td className="py-1.5 pr-3 font-mono text-text-muted text-xs">{h.keyFile ?? t('keyShared')}</td>
                  <td className="py-1.5 pr-3 text-text-muted text-xs">{t(h.source === 'env' ? 'fromEnv' : 'fromSite')}</td>
                  <td className="py-1.5 pr-3 text-text-muted text-xs">{h.note || '—'}</td>
                  <td className="py-1.5 text-right">{h.id !== null && <button aria-label={tu('delete')} type="button" disabled={busy} title={tu('delete')} onClick={() => { if (confirm(t('confirmDelete', { name: h.alias }))) void call(`/api/terminal/hosts/${h.id}`, { method: 'DELETE' }) }} className="p-1 text-text-muted hover:text-red-400"><Trash2 size={14} /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <History size={16} className="ic-security" />
          <h2 className="text-text-primary text-body font-medium">{t('journal')}</h2>
        </div>
        {sessions.length === 0 ? <div className="py-4 text-center text-xs text-text-muted">{t('noSessions')}</div> : (
          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-text-muted text-xs border-b border-border/60">
                {(['when', 'who', 'where', 'duration'] as const).map(k => <th key={k} className="text-left font-medium py-1.5 pr-3">{t(k)}</th>)}
              </tr></thead>
              <tbody>
                {sessions.map(s => (
                  <tr key={s.id} className="border-b border-border/30">
                    <td className="py-1.5 pr-3 font-mono text-text-muted whitespace-nowrap text-xs">{time(s.startedAt)}</td>
                    <td className="py-1.5 pr-3 text-text-primary">{s.username}</td>
                    <td className="py-1.5 pr-3 font-mono text-text-muted text-xs">{s.alias} · {s.target}</td>
                    <td className="py-1.5 pr-3 font-mono text-text-muted text-xs">{mins(s.startedAt, s.endedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
