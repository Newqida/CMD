'use client'

// Settings → Sites. The objects this CMD looks after, and where each one's data comes from.
//
// A connection's address is shown; its token or password is not, and never travels back to the browser — the
// form only ever sends a new secret, and the row says whether one is stored at all.

import { useCallback, useState } from 'react'
import { useTranslations } from 'next-intl'
import { MapPin, Plus, Trash2, Pencil, Check, X, Plug, KeyRound, Activity } from 'lucide-react'

interface SiteRow { id: number; slug: string; name: string; notes: string | null; isDefault: boolean; servers: number; devices: number }
interface ConnRow { id: number; siteId: number; kind: string; name: string; url: string; enabled: boolean; hasSecret: boolean }

// only the kinds the collectors already read. A site's own Proxmox arrives with the per-site collector:
// until then, offering it here would store an address that nothing uses.
const KINDS = ['prometheus', 'loki', 'alertmanager'] as const
const INPUT = 'bg-background border border-border rounded-lg px-2 py-1 text-sm text-text-primary min-w-0'
const BTN = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs text-text-muted hover:text-accent hover:border-accent/50'

export default function SitesSection({ initialSites, initialConnections, canAddSite }: {
  initialSites: SiteRow[]
  initialConnections: ConnRow[]
  /** false for an admin limited to some sites: they run their own and do not add new ones */
  canAddSite: boolean
}) {
  const t = useTranslations('settings.sites')
  // the page already loaded both on the server: the first paint needs no request, and a reload only happens
  // after something was actually changed here
  const [sites, setSites] = useState<SiteRow[]>(initialSites)
  const [conns, setConns] = useState<ConnRow[]>(initialConnections)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [editName, setEditName] = useState('')

  const load = useCallback(async () => {
    const [s, c] = await Promise.all([
      fetch('/api/sites', { cache: 'no-store' }),
      fetch('/api/connections', { cache: 'no-store' }),
    ])
    if (s.ok) setSites(((await s.json()) as { sites: SiteRow[] }).sites)
    if (c.ok) setConns(((await c.json()) as { connections: ConnRow[] }).connections)
  }, [])

  const send = async (url: string, init: RequestInit): Promise<boolean> => {
    setError(null)
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
    if (!r.ok) {
      setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`)
      return false
    }
    await load()
    return true
  }

  const addSite = async () => {
    if (!name.trim()) return
    if (await send('/api/sites', { method: 'POST', body: JSON.stringify({ name }) })) { setName(''); setAdding(false) }
  }

  return (
    <section className="bg-surface border border-border rounded-xl">
      <header className="px-4 py-3 border-b border-border flex items-center gap-2">
        <MapPin size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        {canAddSite && (
          <button onClick={() => setAdding((v) => !v)} className={`${BTN} ml-auto`}><Plus size={14} />{t('add')}</button>
        )}
      </header>

      <p className="px-4 pt-3 text-xs text-text-muted">{t('hint')}</p>
      {error && <p role="alert" className="px-4 pt-2 text-xs text-bad">{error}</p>}

      {adding && (
        <div className="px-4 pt-3 flex items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('namePlaceholder')} className={`${INPUT} flex-1`} maxLength={80} />
          <button onClick={addSite} className={BTN}><Check size={14} />{t('save')}</button>
        </div>
      )}

      <div className="p-4 space-y-4">
        {sites.length === 0 && <p className="text-xs text-text-muted">{t('none')}</p>}
        {sites.map((s) => (
          <article key={s.id} className="border border-border/70 rounded-lg p-3">
            <div className="flex items-center gap-2 flex-wrap">
              {editing === s.id ? (
                <>
                  <input value={editName} onChange={(e) => setEditName(e.target.value)} className={INPUT} maxLength={80} />
                  <button className={BTN} onClick={async () => { if (await send(`/api/sites/${s.id}`, { method: 'PATCH', body: JSON.stringify({ name: editName }) })) setEditing(null) }}><Check size={14} /></button>
                  <button className={BTN} onClick={() => setEditing(null)}><X size={14} /></button>
                </>
              ) : (
                <>
                  <span className="text-sm text-text-primary font-medium">{s.name}</span>
                  <span className="text-xs text-text-muted font-mono">{s.slug}</span>
                  {s.isDefault && <span className="text-xs text-accent">{t('isDefault')}</span>}
                  <span className="text-xs text-text-muted">{t('counts', { servers: s.servers, devices: s.devices })}</span>
                  <button className={`${BTN} ml-auto`} onClick={() => { setEditing(s.id); setEditName(s.name) }}><Pencil size={13} /></button>
                  {!s.isDefault && canAddSite && (
                    <button className={BTN} onClick={() => { if (confirm(t('deleteConfirm', { name: s.name }))) void send(`/api/sites/${s.id}`, { method: 'DELETE' }) }}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </>
              )}
            </div>
            <SiteConnections siteId={s.id} rows={conns.filter((c) => c.siteId === s.id)} send={send} />
          </article>
        ))}
      </div>
    </section>
  )
}

function SiteConnections({ siteId, rows, send }: {
  siteId: number
  rows: ConnRow[]
  send: (url: string, init: RequestInit) => Promise<boolean>
}) {
  const t = useTranslations('settings.sites')
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<string>('prometheus')
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')

  const add = async () => {
    if (!url.trim()) return
    // one field covers the usual case: a Proxmox token secret, or a bearer token for the rest
    const secrets = secret.trim() ? { token: secret.trim() } : undefined
    if (await send('/api/connections', { method: 'POST', body: JSON.stringify({ siteId, kind, name: kind, url, secrets }) })) {
      setUrl(''); setSecret(''); setOpen(false)
    }
  }

  return (
    <div className="mt-3 pl-1 space-y-2">
      <div className="flex items-center gap-2">
        <Plug size={13} className="text-text-muted" />
        <span className="text-xs text-text-muted">{t('connections')}</span>
        <button onClick={() => setOpen((v) => !v)} className={`${BTN} ml-auto`}><Plus size={13} />{t('addConnection')}</button>
      </div>
      {rows.length === 0 && <p className="text-xs text-text-muted">{t('noConnections')}</p>}
      {rows.map((c) => <ConnectionRowView key={c.id} c={c} send={send} />)}
      {open && (
        <div className="flex items-center gap-2 flex-wrap">
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={INPUT}>
            {KINDS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://10.0.0.5:9090" className={`${INPUT} flex-1`} maxLength={300} />
          <input value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={t('secretPlaceholder')} type="password" className={INPUT} maxLength={500} />
          <button onClick={add} className={BTN}><Check size={14} />{t('save')}</button>
        </div>
      )}
    </div>
  )
}

function ConnectionRowView({ c, send }: { c: ConnRow; send: (url: string, init: RequestInit) => Promise<boolean> }) {
  const t = useTranslations('settings.sites')
  const [state, setState] = useState<'idle' | 'checking' | 'ok' | 'bad'>('idle')

  // the check only ever reports whether the address answered: no reply body reaches the browser
  const check = async () => {
    setState('checking')
    const r = await fetch(`/api/connections/${c.id}/check`, { method: 'POST' })
    const body = (await r.json().catch(() => ({}))) as { ok?: boolean }
    setState(r.ok && body.ok ? 'ok' : 'bad')
  }

  const mark = state === 'ok' ? t('checkOk') : state === 'bad' ? t('checkBad') : state === 'checking' ? t('checking') : null
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="text-text-primary w-24 shrink-0">{c.kind}</span>
      <span className="text-text-muted font-mono truncate">{c.url}</span>
      {c.hasSecret && <KeyRound size={12} className="text-accent shrink-0" aria-label={t('hasSecret')} />}
      {mark && <span className={state === 'ok' ? 'text-good shrink-0' : state === 'bad' ? 'text-bad shrink-0' : 'text-text-muted shrink-0'}>{mark}</span>}
      <button className={`${BTN} ml-auto`} onClick={() => void check()} disabled={state === 'checking'}>
        <Activity size={12} />{t('check')}
      </button>
      <button className={BTN} onClick={() => { if (confirm(t('deleteConnectionConfirm'))) void send(`/api/connections/${c.id}`, { method: 'DELETE' }) }}>
        <Trash2 size={12} />
      </button>
    </div>
  )
}
