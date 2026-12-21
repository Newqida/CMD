'use client'

import { useCallback, useEffect, useState } from 'react'
import { useMounted } from '@/lib/useMounted'
import { useTranslations } from 'next-intl'
import { dialledHub, tokenState, when, type EnrolTokenRow, type TokenState } from './agents'

// Settings → Agents, the second card: invitations for servers that have not joined yet.
// A token is shown exactly once, right after it is created — the database keeps only its hash.
// Along with it comes the ready command for the server, so nothing has to be typed by hand.

const DEFAULT_USES = 1
const DEFAULT_HOURS = 24
const MAX_USES = 500
const MAX_HOURS = 24 * 30

/** What each address the hub knows about itself is good for, in one word for the reader. */
const ENDPOINT_KEY = {
  site: 'endpointSite',
  agents: 'endpointAgents',
  tunnel: 'endpointTunnel',
} as const

const STATE_KEY: Record<TokenState, 'tokenLive' | 'tokenExpired' | 'tokenUsedUp' | 'tokenRevoked'> = {
  live: 'tokenLive',
  expired: 'tokenExpired',
  usedUp: 'tokenUsedUp',
  revoked: 'tokenRevoked',
}

export default function EnrolTokensSection({ hubUrl }: { hubUrl: string }) {
  const mounted = useMounted()
  const t = useTranslations('agents')
  const tu = useTranslations('ui')
  const [tokens, setTokens] = useState<EnrolTokenRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // the new token form
  const [label, setLabel] = useState('')
  const [site, setSite] = useState('')
  // the site an invited server belongs to; the list is loaded once, and the field only shows up when this
  // CMD looks after more than one site — a single-site installation has nothing to choose
  const [sites, setSites] = useState<{ id: number; name: string }[]>([])
  const [siteId, setSiteId] = useState<number | ''>('')
  // a collector invitation: the agent it enrols may also report machines of its site that cannot report
  // themselves — an old Windows read over WMI, a box nothing may be installed on
  const [collector, setCollector] = useState(false)
  // power as well as reading: that collector may switch its site's iron off and on. Off by default and
  // only offered next to a collector invitation — power over machines nobody reads would answer to nothing
  const [power, setPower] = useState(false)
  const [maxUses, setMaxUses] = useState(DEFAULT_USES)
  const [hours, setHours] = useState(DEFAULT_HOURS)
  const [secret, setSecret] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // The address the SERVER will dial, which is not the address this browser is open at. They are the same
  // thing only on one network; for a server anywhere else the browser's address is a command that cannot
  // work, and the invitation inside it is spent finding that out. So it is a field, filled in with what
  // this browser used and offering what the hub knows about itself.
  const [endpoint, setEndpoint] = useState('')
  const [endpoints, setEndpoints] = useState<{ url: string; kind: 'site' | 'agents' | 'tunnel' }[]>([])

  // useCallback with no dependencies: it only calls setters, so it is the same function on every render
  // and the effect below can name it honestly instead of leaving it out of the list.
  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const rs = await fetch('/api/sites', { cache: 'no-store' })
      if (rs.ok) setSites(((await rs.json()) as { sites: { id: number; name: string }[] }).sites)
      const re = await fetch('/api/agents/endpoints', { cache: 'no-store' })
      if (re.ok) setEndpoints(((await re.json()) as { endpoints: typeof endpoints }).endpoints)
      const r = await fetch('/api/agents/tokens', { cache: 'no-store' })
      if (!r.ok) throw new Error(`tokens ${r.status}`)
      const j = await r.json()
      setTokens(j.tokens ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
    }
  }, [])


  useEffect(() => {
    queueMicrotask(() => { void refresh() })
  }, [refresh])

  async function create(e: React.FormEvent) {
    e.preventDefault()
    setSecret(null)
    setBusy(true)
    try {
      const r = await fetch('/api/agents/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          label: label || undefined,
          site: site || undefined,
          siteId: siteId === '' ? undefined : siteId,
          collector,
          power: collector && power,
          maxUses, hours,
        }),
      })
      if (!r.ok) {
        const j = await r.json().catch(() => ({}))
        alert(tu('errorX', { e: String(j.error ?? r.status) }))
        return
      }
      const j = await r.json()
      setSecret(j.token)
      setLabel('')
      setSite('')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  async function revoke(id: string) {
    if (!confirm(t('tokenRevokeConfirm'))) return
    const r = await fetch(`/api/agents/tokens/${id}`, { method: 'DELETE' })
    if (!r.ok) {
      const j = await r.json().catch(() => ({}))
      alert(tu('errorX', { e: String(j.error ?? r.status) }))
      return
    }
    await refresh()
  }

  const origin = dialledHub(hubUrl, mounted ? window.location.origin : '')
  // what the commands below are addressed to: what was typed or chosen, and the browser's address until then
  const hub = (endpoint.trim() || origin).replace(/\/+$/, '')
  // One command on the server, which is what stage 4 of the platform plan asks for: the hub serves the
  // bootstrap at /install, it fetches the binary and the units from this same hub and runs install.sh.
  // Copying the agent folder by hand still works and is what Windows does until it has a bootstrap too.
  const command = secret ? `curl -fsSL ${hub}/install | sh -s -- --token ${secret}` : ''
  const folderCommand = secret ? `./install.sh --hub ${hub} --token ${secret}` : ''
  const windowsCommand = secret ? `.\\install.ps1 -Hub ${hub} -Token ${secret}` : ''
  const macCommand = secret ? `sudo ./install-macos.sh --hub ${hub} --token ${secret}` : ''

  return (
    <div className="bg-surface border border-border rounded-sm divide-y divide-border">
      <div className="px-4 py-3 flex items-center justify-between">
        <span className="text-text-muted text-xs">{t('tokensTitle')}</span>
        <button onClick={() => void refresh()} className="text-xs text-text-muted hover:text-text-primary">
          {tu('refresh')}
        </button>
      </div>

      <div className="px-4 py-3">
        <p className="text-text-muted text-xs mb-2">{t('tokensHint')}</p>
        <form onSubmit={create} className="flex gap-2 items-end flex-wrap">
          <Field label={t('label')} className="flex-1 min-w-[160px]">
            <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={64}
              placeholder={t('labelPlaceholder')} className={INPUT} />
          </Field>
          <Field label={t('site')} className="min-w-[120px]">
            <input value={site} onChange={(e) => setSite(e.target.value)} maxLength={64}
              placeholder={t('sitePlaceholder')} className={INPUT} />
          </Field>
          {sites.length > 1 && (
            <Field label={t('ofSite')} className="min-w-[140px]">
              <select value={siteId} onChange={(e) => setSiteId(e.target.value === '' ? '' : Number(e.target.value))} className={INPUT}>
                <option value="">{t('defaultSite')}</option>
                {sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </Field>
          )}
          <label className="flex items-center gap-1.5 text-xs text-text-muted pb-1 cursor-pointer"
            title={t('collectorHint')}>
            <input type="checkbox" checked={collector} onChange={(e) => setCollector(e.target.checked)}
              className="accent-accent" />
            {t('collector')}
          </label>
          {collector && (
            <label className="flex items-center gap-1.5 text-xs text-text-muted pb-1 cursor-pointer"
              title={t('powerHint')}>
              <input type="checkbox" checked={power} onChange={(e) => setPower(e.target.checked)}
                className="accent-accent" />
              {t('power')}
            </label>
          )}
          <Field label={t('maxUses')}>
            <input type="number" min={1} max={MAX_USES} value={maxUses}
              onChange={(e) => setMaxUses(Number(e.target.value))} className={`${INPUT} w-20`} />
          </Field>
          <Field label={t('hours')}>
            <input type="number" min={1} max={MAX_HOURS} value={hours}
              onChange={(e) => setHours(Number(e.target.value))} className={`${INPUT} w-20`} />
          </Field>
          <button type="submit" disabled={busy}
            className="bg-accent text-background px-3 py-1 rounded-sm text-body hover:opacity-90 disabled:opacity-50">
            {busy ? tu('saving') : t('create')}
          </button>
        </form>

        {/* Which address the commands below are addressed to. It governs both blocks — the ready command
            for a token just created, and the standing commands underneath — because both are copied to a
            server, and a server dials what it can reach rather than what an admin happens to be looking
            at. Left empty it is this browser's address, which is right on one network and wrong beyond it. */}
        <div className="mt-3">
          <Field label={t('endpoint')} className="max-w-md">
            <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} list="cmd-agent-endpoints"
              placeholder={origin} maxLength={200} className={INPUT} />
          </Field>
          <datalist id="cmd-agent-endpoints">
            {endpoints.map((e) => <option key={e.url} value={e.url} />)}
          </datalist>
          <p className="text-text-muted text-xs mt-1">{t('endpointHint')}</p>
          {endpoints.length > 0 && (
            <div className="flex gap-2 flex-wrap mt-1.5">
              {endpoints.map((e) => (
                <button type="button" key={e.url} onClick={() => setEndpoint(e.url)}
                  className="text-xs border border-border rounded-sm px-2 py-0.5 text-text-muted hover:text-accent hover:border-accent">
                  <span className="font-mono">{e.url}</span>
                  <span className="ml-1.5">· {t(ENDPOINT_KEY[e.kind])}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* The commands a server needs, always here and always copyable. The ones above exist only in the
            minute a token is shown; these are the ones somebody comes looking for later — when a server
            has to be re-installed, moved to another hub or cleaned off entirely. The invitation is a
            placeholder here, because an invitation is shown once and never kept. */}
        <div className="mt-3 border border-border rounded-sm">
          <div className="px-3 py-2 text-xs text-text-muted">{t('commandsTitle')}</div>
          <div className="px-3 pb-3 space-y-3">
            <p className="text-text-muted text-xs">{t('commandsHint')}</p>
            <div>
              <p className="text-text-primary text-body">{t('cmdInstallTitle')}</p>
              <Copyable value={`curl -fsSL ${hub}/install | sh -s -- --token ${t('tokenPlaceholder')}`} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('cmdRepairTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('cmdRepairHint')}</p>
              <Copyable value={`cd /opt/cmd-agent && ./install.sh --hub ${hub} --token ${t('tokenPlaceholder')}`} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('cmdRemoveTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('cmdRemoveHint')}</p>
              <Copyable value={'cd /opt/cmd-agent && ./install.sh --uninstall'} />
            </div>
          </div>
        </div>

        {secret && (
          <div className="mt-3 p-3 bg-background border border-yellow-400/40 rounded-sm space-y-3">
            <div>
              <p className="text-text-primary text-body">{t('secretTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('secretHint')}</p>
              <Copyable value={secret} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('installTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('installHint')}</p>
              <Copyable value={command} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('installFolderTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('installFolderHint')}</p>
              <Copyable value={folderCommand} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('installWindowsTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('installWindowsHint')}</p>
              <Copyable value={windowsCommand} />
            </div>
            <div>
              <p className="text-text-primary text-body">{t('installMacTitle')}</p>
              <p className="text-text-muted text-xs mt-0.5">{t('installMacHint')}</p>
              <Copyable value={macCommand} />
            </div>
          </div>
        )}
      </div>

      {loading && <div className="px-4 py-3 text-text-muted text-xs">{tu('loading')}</div>}
      {error && <div className="px-4 py-3 text-red-500 text-body">{tu('errorX', { e: error })}</div>}

      {!loading && !error && tokens.length === 0 && (
        <div className="px-4 py-3 text-text-muted text-xs">{t('noTokens')}</div>
      )}

      {!loading && !error && tokens.length > 0 && (
        <div className="px-4 py-3 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-xs">
                <th className="text-left py-2">{t('label')}</th>
                <th className="text-left py-2">{t('site')}</th>
                {sites.length > 1 && <th className="text-left py-2">{t('ofSite')}</th>}
                <th className="text-left py-2">{t('uses')}</th>
                <th className="text-left py-2">{t('expires')}</th>
                <th className="text-left py-2">{t('state')}</th>
                <th className="text-left py-2">{t('createdBy')}</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tokens.map((x) => {
                const state = tokenState(x)
                return (
                  <tr key={x.id}>
                    <td className="py-2 text-text-primary">
                      {x.label ?? '—'}
                      {x.collector && <span className="ml-1.5 text-text-muted text-xs">· {t('collector')}</span>}
                      {x.power && <span className="ml-1.5 text-warning text-xs">· {t('power')}</span>}
                    </td>
                    <td className="py-2 text-text-muted text-xs">{x.site ?? '—'}</td>
                    {sites.length > 1 && <td className="py-2 text-text-muted text-xs">{x.siteRef?.name ?? t('defaultSite')}</td>}
                    <td className="py-2 text-text-muted text-xs font-mono">{x.uses}/{x.maxUses}</td>
                    <td className="py-2 text-text-muted text-xs">{when(x.expiresAt)}</td>
                    <td className={`py-2 text-xs ${state === 'live' ? 'text-text-primary' : 'text-text-muted'}`}>
                      {t(STATE_KEY[state])}
                    </td>
                    <td className="py-2 text-text-muted text-xs">{x.createdBy ?? '—'}</td>
                    <td className="py-2 text-right">
                      {state === 'live' && (
                        <button onClick={() => void revoke(x.id)} className="text-body text-red-500 hover:text-red-400">
                          {t('tokenRevoke')}
                        </button>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

const INPUT = 'w-full bg-background border border-border rounded-sm px-2 py-1 text-body mt-1'

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label className="text-text-muted text-xs">{label}</label>
      {children}
    </div>
  )
}

/** One line of text with a Copy button — used for the token and for the command. */
function Copyable({ value }: { value: string }) {
  const tu = useTranslations('ui')
  const [done, setDone] = useState(false)
  return (
    <div className="flex gap-2 items-center mt-1">
      <code className="text-body text-accent break-all flex-1">{value}</code>
      <button
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setDone(true)
            setTimeout(() => setDone(false), 1500)
          })
        }}
        className="text-xs text-text-muted hover:text-text-primary shrink-0"
      >
        {done ? tu('copied') : tu('copy')}
      </button>
    </div>
  )
}
