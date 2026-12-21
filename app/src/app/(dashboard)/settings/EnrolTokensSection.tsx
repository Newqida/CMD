'use client'

// Settings → Agents, "Add a server". Three fields make an invitation, and what comes back is one command for the
// system the server runs. The invitation is inside the command and is shown this once: the database keeps its hash.
// Everything else about agents — updating, repairing, removing — is in the guide (/wiki/guide#agents).

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Plus } from 'lucide-react'
import { useMounted } from '@/lib/useMounted'
import { dialledHub, tokenState, when, type EnrolTokenRow, type TokenState } from './agents'

const DEFAULT_USES = 1
const DEFAULT_HOURS = 24
const MAX_USES = 500
const MAX_HOURS = 24 * 30

const STATE_KEY: Record<TokenState, 'tokenLive' | 'tokenExpired' | 'tokenUsedUp' | 'tokenRevoked'> = {
  live: 'tokenLive', expired: 'tokenExpired', usedUp: 'tokenUsedUp', revoked: 'tokenRevoked',
}

const SYSTEMS = ['linux', 'windows', 'folder'] as const
type System = (typeof SYSTEMS)[number]
const COMMAND: Record<System, (hub: string, token: string) => string> = {
  linux: (hub, token) => `curl -fsSL ${hub}/install | sh -s -- --token ${token}`,
  windows: (hub, token) => `.\\install.ps1 -Hub ${hub} -Token ${token}`,
  folder: (hub, token) => `./install.sh --hub ${hub} --token ${token}`,
}

export default function EnrolTokensSection({ hubUrl }: { hubUrl: string }) {
  const mounted = useMounted()
  const t = useTranslations('agents')
  const tu = useTranslations('ui')
  const [tokens, setTokens] = useState<EnrolTokenRow[]>([])
  const [error, setError] = useState<string | null>(null)
  const [all, setAll] = useState(false)

  const [label, setLabel] = useState('')
  const [site, setSite] = useState('')
  // the list is only a choice when this CMD looks after more than one site
  const [sites, setSites] = useState<{ id: number; name: string }[]>([])
  const [siteId, setSiteId] = useState<number | ''>('')
  // a collector may also report machines of its site that cannot report themselves; power over them is a second,
  // separate grant, offered only next to it
  const [collector, setCollector] = useState(false)
  const [power, setPower] = useState(false)
  const [maxUses, setMaxUses] = useState(DEFAULT_USES)
  const [hours, setHours] = useState(DEFAULT_HOURS)
  // the address the SERVER dials. The hub's own is right on one network; a server elsewhere needs another
  const [address, setAddress] = useState('')
  const [secret, setSecret] = useState<string | null>(null)
  const [system, setSystem] = useState<System>('linux')
  const [busy, setBusy] = useState(false)

  const refresh = useCallback(async () => {
    setError(null)
    try {
      const [rs, r] = await Promise.all([fetch('/api/sites', { cache: 'no-store' }), fetch('/api/agents/tokens', { cache: 'no-store' })])
      if (rs.ok) setSites(((await rs.json()) as { sites: { id: number; name: string }[] }).sites)
      if (!r.ok) throw new Error(`tokens ${r.status}`)
      setTokens(((await r.json()) as { tokens?: EnrolTokenRow[] }).tokens ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }, [])
  useEffect(() => { queueMicrotask(() => { void refresh() }) }, [refresh])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setSecret(null); setBusy(true); setError(null)
    try {
      const r = await fetch('/api/agents/tokens', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ label: label || undefined, site: site || undefined, siteId: siteId === '' ? undefined : siteId, collector, power: collector && power, maxUses, hours }),
      })
      const j = (await r.json().catch(() => ({}))) as { token?: string; error?: string }
      if (!r.ok || !j.token) { setError(String(j.error ?? r.status)); return }
      setSecret(j.token); setLabel(''); setSite('')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (!confirm(t('tokenRevokeConfirm'))) return
    const r = await fetch(`/api/agents/tokens/${id}`, { method: 'DELETE' })
    if (!r.ok) setError(String(((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status))
    else await refresh()
  }

  const own = dialledHub(hubUrl, mounted ? window.location.origin : '')
  const hub = (address.trim() || own).replace(/\/+$/, '')
  const shown = tokens.filter((x) => all || tokenState(x) === 'live')
  const old = tokens.length - tokens.filter((x) => tokenState(x) === 'live').length

  return (
    <section className="rounded-xl border border-border bg-surface">
      <header className="flex items-center gap-2 border-b border-border px-4 py-3">
        <Plus size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('addTitle')}</h2>
        <Link href="/wiki/guide#agents" className="ml-auto text-xs text-text-muted hover:text-accent">{t('howItWorks')}</Link>
      </header>

      <form onSubmit={create} className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label={t('label')} className="min-w-[150px] flex-1"><input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64} placeholder={t('labelPlaceholder')} className={INPUT} /></Field>
          <Field label={t('site')} className="min-w-[150px] flex-1"><input value={site} onChange={(e) => setSite(e.target.value)} maxLength={64} placeholder={t('sitePlaceholder')} className={INPUT} /></Field>
          {sites.length > 1 && (
            <Field label={t('ofSite')} className="min-w-[140px]">
              <select value={siteId} onChange={(e) => setSiteId(e.target.value === '' ? '' : Number(e.target.value))} className={INPUT}>
                <option value="">{t('defaultSite')}</option>
                {sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
          )}
          <button type="submit" disabled={busy} className="rounded-sm bg-accent px-3 py-1.5 text-body text-background hover:opacity-90 disabled:opacity-50">{busy ? tu('saving') : t('create')}</button>
        </div>
        <Check on={collector} set={setCollector}>{t('collectorAsk')}</Check>
        <details className="text-xs">
          <summary className="cursor-pointer text-text-muted hover:text-text-primary">{t('more')}</summary>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <Field label={t('maxUses')} className="w-24"><input type="number" min={1} max={MAX_USES} value={maxUses} onChange={(e) => setMaxUses(Number(e.target.value))} className={INPUT} /></Field>
            <Field label={t('hours')} className="w-24"><input type="number" min={1} max={MAX_HOURS} value={hours} onChange={(e) => setHours(Number(e.target.value))} className={INPUT} /></Field>
            <Field label={t('endpoint')} className="min-w-[240px] flex-1"><input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={200} placeholder={own} className={INPUT} /></Field>
          </div>
          {collector && <div className="mt-3"><Check on={power} set={setPower}>{t('powerAsk')}</Check></div>}
        </details>
      </form>

      {secret && (
        <div className="mx-4 mb-4 space-y-2 rounded-lg border border-accent/40 bg-background p-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex overflow-hidden rounded-sm border border-border text-xs" role="radiogroup" aria-label={t('os')}>
              {SYSTEMS.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={system === s} onClick={() => setSystem(s)}
                  className={`px-2 py-1 ${system === s ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}>{t(`system.${s}`)}</button>
              ))}
            </div>
            <span className="text-xs text-text-muted">{t(`systemHint.${system}`)}</span>
          </div>
          <Copyable value={COMMAND[system](hub, secret)} />
          <p className="text-xs text-amber-400">{t('secretOnce')}</p>
        </div>
      )}

      {error && <p role="alert" className="px-4 pb-3 text-xs text-red-400">{tu('errorX', { e: error })}</p>}

      {tokens.length > 0 && (
        <div className="border-t border-border px-4 py-3 text-xs">
          <ul className="divide-y divide-border/60">
            {shown.map((x) => {
              const state = tokenState(x)
              return (
                <li key={x.id} className={`flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5 ${state === 'live' ? '' : 'text-text-muted'}`}>
                  <span className={state === 'live' ? 'text-text-primary' : ''}>{x.label || t('invitation')}</span>
                  <span className="text-text-muted">{[x.site, sites.length > 1 && (x.siteRef?.name ?? t('defaultSite')), x.collector && t('collector'), x.power && t('power')].filter(Boolean).join(' · ')}</span>
                  <span className="ml-auto text-text-muted">{state === 'live' ? t('liveUntil', { left: x.maxUses - x.uses, d: when(x.expiresAt) ?? '' }) : t(STATE_KEY[state])}</span>
                  {state === 'live' && <button type="button" onClick={() => void revoke(x.id)} className="text-red-500 hover:text-red-400">{t('tokenRevoke')}</button>}
                </li>
              )
            })}
          </ul>
          {old > 0 && <button type="button" onClick={() => setAll((v) => !v)} className="pt-1 text-text-muted hover:text-text-primary">{all ? t('hideOld') : t('showOld', { n: old })}</button>}
        </div>
      )}
    </section>
  )
}

const INPUT = 'mt-1 w-full rounded-sm border border-border bg-background px-2 py-1 text-body text-text-primary'

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return <label className={`block text-xs text-text-muted ${className ?? ''}`}>{label}{children}</label>
}

function Check({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-xs text-text-muted">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="accent-accent" />{children}
    </label>
  )
}

/** One command with a button to copy it; without https the browser has no clipboard, and one click selects the line. */
function Copyable({ value }: { value: string }) {
  const tu = useTranslations('ui')
  const [done, setDone] = useState(false)
  return (
    <div className="flex items-center gap-2">
      <code className="flex-1 select-all break-all font-mono text-body text-accent">{value}</code>
      {window.isSecureContext && (
        <button type="button" className="shrink-0 text-xs text-text-muted hover:text-text-primary"
          onClick={() => { void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}>
          {done ? tu('copied') : tu('copy')}
        </button>
      )}
    </div>
  )
}
