'use client'

// At the foot of a site's page, folded: the objects this CMD looks after — their names, their clients, and a
// Prometheus, Loki or second Proxmox to read when a site has one. An installation of agents needs none of it.
//
// A connection's address is shown; its token or password is not, and never travels back to the browser — the
// form only ever sends a new secret, and the row says whether one is stored at all.

import { useCallback, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { ChevronRight, Plus, Trash2, Pencil, Check, X, Plug, KeyRound, Activity, Users, FileDown } from 'lucide-react'

interface SiteRow { id: number; slug: string; name: string; notes: string | null; isDefault: boolean; clientId: number | null; clientName: string | null; servers: number; devices: number }
export interface ClientRow { id: number; slug: string; name: string; notes: string | null; sites: number }
interface ConnRow { id: number; siteId: number; kind: string; name: string; url: string; enabled: boolean; hasSecret: boolean }

// every kind something actually reads. A site's own Proxmox is read read-only through lib/proxmoxSite.ts
// (the site's page lists its machines); the installation's own platform still comes from .env, which is the
// path its dashboard and power buttons depend on.
const KINDS = ['prometheus', 'loki', 'alertmanager', 'proxmox'] as const
const INPUT = 'bg-background border border-border rounded-lg px-2 py-1 text-sm text-text-primary min-w-0'
const BTN = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border text-xs text-text-muted hover:text-accent hover:border-accent/50'

export default function SitesSection({ initialSites, initialConnections, initialClients, canAddSite }: {
  initialSites: SiteRow[]
  initialConnections: ConnRow[]
  /** who the sites belong to; empty for an installation that looks after its own iron */
  initialClients: ClientRow[]
  /** false for an admin limited to some sites: they run their own and do not add new ones */
  canAddSite: boolean
}) {
  const t = useTranslations('settings.sites')
  const router = useRouter()
  // the page already loaded both on the server: the first paint needs no request, and a reload only happens
  // after something was actually changed here
  const [sites, setSites] = useState<SiteRow[]>(initialSites)
  const [conns, setConns] = useState<ConnRow[]>(initialConnections)
  const [clients, setClients] = useState<ClientRow[]>(initialClients)
  const [error, setError] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [editing, setEditing] = useState<number | null>(null)
  const [editName, setEditName] = useState('')
  const [editClient, setEditClient] = useState<number | ''>('')

  const load = useCallback(async () => {
    const [s, c, cl] = await Promise.all([
      fetch('/api/sites', { cache: 'no-store' }),
      fetch('/api/connections', { cache: 'no-store' }),
      canAddSite ? fetch('/api/clients', { cache: 'no-store' }) : Promise.resolve(null),
    ])
    if (s.ok) setSites(((await s.json()) as { sites: SiteRow[] }).sites)
    if (c.ok) setConns(((await c.json()) as { connections: ConnRow[] }).connections)
    if (cl?.ok) setClients(((await cl.json()) as { clients: ClientRow[] }).clients)
  }, [canAddSite])

  const send = async (url: string, init: RequestInit): Promise<boolean> => {
    setError(null)
    const r = await fetch(url, { headers: { 'Content-Type': 'application/json' }, ...init })
    if (!r.ok) {
      setError(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`)
      return false
    }
    await load()
    router.refresh()   // the page above shows the name too
    return true
  }

  const addSite = async () => {
    if (!name.trim()) return
    if (await send('/api/sites', { method: 'POST', body: JSON.stringify({ name }) })) { setName(''); setAdding(false) }
  }

  return (
    <section className="bg-surface border border-border rounded-xl">
      <header className="px-4 py-3 flex items-center gap-2">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex items-center gap-2 text-sm font-medium text-text-primary hover:text-accent">
          <ChevronRight size={15} className={`text-text-muted transition-transform ${open ? 'rotate-90' : ''}`} />{t('title')}
        </button>
        {open && canAddSite && (
          <button onClick={() => setAdding((v) => !v)} className={`${BTN} ml-auto`}><Plus size={14} />{t('add')}</button>
        )}
      </header>

      {open && <>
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
                  {/* whose site it is: only an unlimited admin may hand it over, so only they get the field */}
                  {canAddSite && clients.length > 0 && (
                    <select value={editClient} onChange={(e) => setEditClient(e.target.value === '' ? '' : Number(e.target.value))} className={INPUT}>
                      <option value="">{t('noClient')}</option>
                      {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                  <button className={BTN} onClick={async () => {
                    const patch = canAddSite && clients.length > 0
                      ? { name: editName, clientId: editClient === '' ? null : editClient }
                      : { name: editName }
                    if (await send(`/api/sites/${s.id}`, { method: 'PATCH', body: JSON.stringify(patch) })) setEditing(null)
                  }}><Check size={14} /></button>
                  <button className={BTN} onClick={() => setEditing(null)}><X size={14} /></button>
                </>
              ) : (
                <>
                  <span className="text-sm text-text-primary font-medium">{s.name}</span>
                  <span className="text-xs text-text-muted font-mono">{s.slug}</span>
                  {s.clientName && <span className="text-xs text-text-muted">· {s.clientName}</span>}
                  {s.isDefault && <span className="text-xs text-accent">{t('isDefault')}</span>}
                  <span className="text-xs text-text-muted">{t('counts', { servers: s.servers, devices: s.devices })}</span>
                  <button className={`${BTN} ml-auto`} onClick={() => { setEditing(s.id); setEditName(s.name); setEditClient(s.clientId ?? '') }}><Pencil size={13} /></button>
                  {!s.isDefault && canAddSite && (
                    <button className={BTN} onClick={() => { if (confirm(t('deleteConfirm', { name: s.name }))) void send(`/api/sites/${s.id}`, { method: 'DELETE' }) }}>
                      <Trash2 size={13} />
                    </button>
                  )}
                </>
              )}
            </div>
            <SiteConnections siteId={s.id} rows={conns.filter((c) => c.siteId === s.id)} send={send} reload={async () => { await load(); router.refresh() }}
              isDefault={s.isDefault} />
          </article>
        ))}
        {/* clients are a layer above the site, and only an installation that looks after somebody else's
            sites needs one — so the card is here, small, and not a tab of its own */}
        {canAddSite && <Clients rows={clients} send={send} />}
      </div>
      </>}
    </section>
  )
}

function Clients({ rows, send }: { rows: ClientRow[]; send: (url: string, init: RequestInit) => Promise<boolean> }) {
  const t = useTranslations('settings.sites')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')

  const add = async () => {
    if (!name.trim()) return
    if (await send('/api/clients', { method: 'POST', body: JSON.stringify({ name }) })) { setName(''); setOpen(false) }
  }

  return (
    <div className="border border-border/70 rounded-lg p-3">
      <div className="flex items-center gap-2">
        <Users size={14} className="text-accent" />
        <h3 className="text-sm text-text-primary">{t('clientsTitle')}</h3>
        <button className={`${BTN} ml-auto`} onClick={() => setOpen((v) => !v)}><Plus size={13} />{t('clientAdd')}</button>
      </div>
      <p className="mt-1 text-xs text-text-muted">{t('clientsHint')}</p>

      {open && (
        <div className="mt-2 flex items-center gap-2">
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('clientNamePlaceholder')}
            className={`${INPUT} flex-1`} maxLength={80} />
          <button onClick={add} className={BTN}><Check size={14} />{t('save')}</button>
        </div>
      )}

      {rows.length > 0 && (
        <ul className="mt-2 space-y-1">
          {rows.map((c) => (
            <li key={c.id} className="flex items-center gap-2 text-xs">
              <span className="text-text-primary">{c.name}</span>
              <span className="text-text-muted font-mono">{c.slug}</span>
              <span className="text-text-muted">{t('clientSites', { n: c.sites })}</span>
              <button className={`${BTN} ml-auto`}
                onClick={() => { if (confirm(t('clientDeleteConfirm', { name: c.name }))) void send(`/api/clients/${c.id}`, { method: 'DELETE' }) }}>
                <Trash2 size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SiteConnections({ siteId, rows, send, reload, isDefault }: {
  siteId: number
  rows: ConnRow[]
  send: (url: string, init: RequestInit) => Promise<boolean>
  reload: () => Promise<void>
  /** the site CMD was installed for: the one the files on the hub's disk describe */
  isDefault: boolean
}) {
  const t = useTranslations('settings.sites')
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState<string>('prometheus')
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [taken, setTaken] = useState<string | null>(null)

  const add = async () => {
    if (!url.trim()) return
    // one field covers the usual case: a Proxmox token secret, or a bearer token for the rest
    const secrets = secret.trim() ? { token: secret.trim() } : undefined
    if (await send('/api/connections', { method: 'POST', body: JSON.stringify({ siteId, kind, name: kind, url, secrets }) })) {
      setUrl(''); setSecret(''); setOpen(false)
    }
  }

  // what the installation already has in its files becomes this site's connections; a kind that is already
  // here is left alone, so pressing it twice changes nothing
  const fromFiles = async () => {
    setTaken(null)
    const r = await fetch(`/api/sites/${siteId}/from-files`, { method: 'POST' })
    const body = (await r.json().catch(() => ({}))) as { added?: string[]; skipped?: string[]; found?: number }
    if (!r.ok) { setTaken(t('fromFilesFailed')); return }
    const added = body.added ?? []
    setTaken(added.length > 0 ? t('fromFilesAdded', { kinds: added.join(', ') }) : t('fromFilesNothing'))
    if (added.length > 0) await reload()
  }

  return (
    <div className="mt-3 pl-1 space-y-2">
      <div className="flex items-center gap-2">
        <Plug size={13} className="text-text-muted" />
        <span className="text-xs text-text-muted">{t('connections')}</span>
        {/* the files on the hub's disk describe one site — this one. Their addresses become rows here, after
            which every site is described the same way and the files are only where the first one started. */}
        {isDefault && (
          <button onClick={() => void fromFiles()} className={`${BTN} ml-auto`} title={t('fromFilesHint')}>
            <FileDown size={13} />{t('fromFiles')}
          </button>
        )}
        <button onClick={() => setOpen((v) => !v)} className={`${BTN} ${isDefault ? '' : 'ml-auto'}`}><Plus size={13} />{t('addConnection')}</button>
      </div>
      {taken && <p className="text-xs text-text-muted">{taken}</p>}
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
