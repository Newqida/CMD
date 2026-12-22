'use client'

// What the collector of this site reads over the network: a Proxmox host, a switch, a server's management controller. A person gives an address and a
// login, and within a quarter of a minute the row says how it went (lib/sources.ts, agent/sources.go).
//
// The password is sent once, over HTTPS, and is sealed to the collector before it is stored: there is no field to
// show it again, here or anywhere.

import Link from 'next/link'
import { Fragment, useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { Activity, ChevronDown, CircuitBoard, KeyRound, Lock, Network, Plus, Server, Trash2 } from 'lucide-react'
import { useMounted } from '@/lib/useMounted'
import type { SourceCollectorRow, SourceKind, SourceRow } from '@/lib/sources'
import type { PortRow } from '@/lib/sourcePorts'

interface Resp { sources: SourceRow[]; collectors: SourceCollectorRow[]; hosts: { id: string; name: string }[]; https: boolean }

const STATUSES = ['waiting', 'ok', 'limited', 'wrong-login', 'no-answer', 'no-rights', 'needs-token', 'cert-changed', 'needs-secret', 'error'] as const
const PROBLEMS = ['address', 'address-local', 'username', 'password', 'password-short', 'https', 'no-collector', 'collector-old', 'taken', 'not-found', 'host'] as const
const ICON = { proxmox: Server, snmp: Network, bmc: CircuitBoard, exporter: Activity } as const
const REMOVE = { proxmox: 'removeHost', snmp: 'removeSwitch', bmc: 'removeBmc', exporter: 'removeExporter' } as const
const TONE: Record<string, string> = { ok: 'bg-accent', limited: 'bg-warn', waiting: 'bg-text-muted animate-pulse' }
const INPUT = 'w-full bg-background border border-border rounded-md px-2.5 py-1.5 text-sm text-text-primary'
// The login of a device, not of this site: a password manager offered to fill and save it, and left its menu hanging over
// the page once the form had closed
const NO_VAULT = { 'data-bwignore': 'true', 'data-1p-ignore': 'true', 'data-lpignore': 'true', 'data-form-type': 'other' }
// A field taken off the page while it has the focus never says it lost it, and a password manager's menu stays over the
// page where the field was
const leaveField = () => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur() }
const BTN = 'text-sm px-3 py-1.5 rounded-md border border-accent/40 text-accent hover:bg-accent/10 disabled:opacity-50 disabled:cursor-not-allowed transition-colors'
const QUIET = 'text-sm px-3 py-1.5 rounded-md border border-border text-text-muted hover:text-text-primary transition-colors'

function rate(b: number | null): string {
  if (b === null || !Number.isFinite(b)) return '—'
  const bits = b * 8
  return bits >= 1e9 ? `${(bits / 1e9).toFixed(1)} Gb/s` : bits >= 1e6 ? `${(bits / 1e6).toFixed(1)} Mb/s` : bits >= 1e3 ? `${(bits / 1e3).toFixed(0)} kb/s` : `${bits.toFixed(0)} b/s`
}
const speed = (mbps: number) => (mbps >= 1000 ? `${mbps / 1000}G` : mbps > 0 ? `${mbps}M` : '')

// The two answers people meet most are said in their own language with what to do; anything else is the agent's words.
function Why({ kind, detail }: { kind: SourceKind; detail: string }) {
  const t = useTranslations('sources')
  if (/does not know how to read/.test(detail)) return <p className="text-xs text-text-muted mt-0.5">{t('whyOld')} <code className="font-mono text-text-primary">/usr/local/bin/cmd-agent-update</code></p>
  if (kind === 'snmp' && /^no answer/.test(detail)) return <p className="text-xs text-text-muted mt-0.5">{t('whySnmp')}</p>
  return <div className="text-xs text-text-muted font-mono break-words mt-0.5">{detail}</div>
}

export default function SiteSources({ siteId }: { siteId: number }) {
  const t = useTranslations('sources')
  const mounted = useMounted()
  const [data, setData] = useState<Resp | null>(null)
  // null — closed; '' — a new one; an id — that source again
  const [form, setForm] = useState<string | null>(null)
  const [ports, setPorts] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  const load = useCallback(async () => {
    const r = await fetch(`/api/sites/${siteId}/sources`, { cache: 'no-store' }).catch(() => null)
    if (r?.ok) setData((await r.json()) as Resp)
    return r?.status ?? 0
  }, [siteId])

  // quick while an answer is being waited for, slow the rest of the time
  const waiting = data?.sources.some((s) => s.status === 'waiting' && s.collectorOnline) ?? false
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      const code = await load()
      if (alive && code !== 401 && code !== 403) timer = setTimeout(() => void tick(), waiting ? 3000 : 5000)
    }
    queueMicrotask(() => { if (alive) void tick() })
    return () => { alive = false; clearTimeout(timer) }
  }, [load, waiting])

  // an admin who may not run this site gets nothing back, and no empty box either
  if (!data) return null

  const remove = async (s: SourceRow) => {
    if (!confirm(t(REMOVE[s.kind], { name: s.name }))) return
    const r = await fetch(`/api/sites/${siteId}/sources/${s.id}`, { method: 'DELETE' }).catch(() => null)
    setFailed(!r?.ok)
    await load()
  }

  const ready = data.collectors.some((c) => c.ready)
  const editing = form ? data.sources.find((s) => s.id === form) ?? null : null

  return (
    <section id="sources" className="bg-surface border border-border rounded-xl divide-y divide-border/60 scroll-mt-4">
      <div className="px-4 py-3 flex items-start gap-3 flex-wrap">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
          <p className="text-xs text-text-muted mt-0.5">{t('intro')}</p>
        </div>
        {ready && data.https && form === null && (
          <button type="button" onClick={() => setForm('')} className={`${BTN} flex items-center gap-1.5`}><Plus size={14} />{t('add')}</button>
        )}
      </div>

      {!ready && (
        <p className="px-4 py-3 text-xs text-text-muted">
          {data.collectors.length === 0 ? t('noCollector') : t('oldCollector', { name: data.collectors[0].name })}{' '}
          {data.collectors.length === 0
            ? <Link href="/settings?tab=agents" className="text-accent hover:underline">{t('toAgents')}</Link>
            : <code className="font-mono text-text-primary">/usr/local/bin/cmd-agent-update</code>}
        </p>
      )}
      {ready && !data.https && <p className="px-4 py-3 text-xs text-warn flex items-center gap-1.5"><Lock size={13} />{t('needHttps')}</p>}

      {form !== null && (
        <SourceForm key={form} siteId={siteId} editing={editing} collectors={data.collectors.filter((c) => c.ready)} hosts={data.hosts}
          onDone={() => { leaveField(); setForm(null); void load() }} onCancel={() => { leaveField(); setForm(null) }} />
      )}

      {data.sources.length === 0
        ? ready && form === null && <p className="px-4 py-6 text-center text-xs text-text-muted">{t('empty')}</p>
        : (
          <ul className="divide-y divide-border/60">
            {data.sources.map((s) => {
              const status = STATUSES.find((x) => x === s.status) ?? 'error'
              const Icon = ICON[s.kind]
              const about = s.device ? [s.device.vendor, s.device.model, s.device.serial, s.bmc && t('bmcRead', { via: s.bmc.via === 'ipmi' ? 'IPMI' : 'Redfish', n: s.bmc.sensors })].filter(Boolean).join(' · ') : s.metrics !== null ? t('exporterRead', { n: s.metrics }) : ''
              return (
                <li key={s.id} className="px-4 py-3">
                  <div className="flex items-start gap-3 flex-wrap">
                    <Icon size={16} className="text-accent mt-0.5 shrink-0" />
                    <div className="min-w-0 flex-1 basis-60">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        {s.href ? <Link href={s.href} className="text-sm text-text-primary hover:text-accent">{s.name}</Link> : <span className="text-sm text-text-primary">{s.name}</span>}
                        <span className="text-xs text-text-muted">{t(`kind.${s.kind}`)} · <span className="font-mono">{s.address}</span></span>
                      </div>
                      {about && <div className="text-xs text-text-muted">{about}</div>}
                      <div className="flex items-start gap-1.5 mt-1 text-xs">
                        <span className={`w-1.5 h-1.5 rounded-full shrink-0 mt-[0.35rem] ${TONE[status] ?? 'bg-bad'}`} />
                        <span className={status === 'ok' || status === 'waiting' ? 'text-text-muted' : status === 'limited' ? 'text-warn' : 'text-bad'}>
                          {s.collectorOnline ? t(`status.${status}`) : t('collectorQuiet', { name: s.collector })}
                          {s.checkedAt && mounted && <span className="text-text-muted"> · {new Date(s.checkedAt).toLocaleTimeString()}</span>}
                        </span>
                      </div>
                      {s.detail && status !== 'ok' && <Why kind={s.kind} detail={s.detail} />}
                      {s.fingerprint && (
                        <details className="text-xs text-text-muted mt-1">
                          <summary className="cursor-pointer hover:text-text-primary">{t('fingerprint')}</summary>
                          <div className="font-mono break-all mt-1">{s.fingerprint}</div>
                          <div className="mt-1">{t(s.kind === 'bmc' ? 'fingerprintBmc' : 'fingerprintWhere')}</div>
                        </details>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {s.ports && (
                        <button type="button" onClick={() => setPorts(ports === s.id ? null : s.id)} aria-expanded={ports === s.id}
                          className="flex items-center gap-1 text-xs text-text-muted hover:text-text-primary px-2 py-1">
                          {t('portsUp', { up: s.ports.up, total: s.ports.total })}<ChevronDown size={13} className={ports === s.id ? '' : '-rotate-90'} />
                        </button>
                      )}
                      <button type="button" onClick={() => setForm(s.id)} disabled={!data.https || !ready} title={t('edit')} aria-label={t('edit')}
                        className="p-1.5 text-text-muted hover:text-accent disabled:opacity-40"><KeyRound size={15} /></button>
                      <button type="button" onClick={() => void remove(s)} title={t('remove')} aria-label={t('remove')}
                        className="p-1.5 text-text-muted hover:text-bad"><Trash2 size={15} /></button>
                    </div>
                  </div>
                  {ports === s.id && <Ports siteId={siteId} id={s.id} />}
                </li>
              )
            })}
          </ul>
        )}
      {failed && <p role="alert" className="px-4 py-2 text-xs text-bad">{t('problem.unknown')}</p>}
    </section>
  )
}

function SourceForm({ siteId, editing, collectors, hosts, onDone, onCancel }: {
  siteId: number; editing: SourceRow | null; collectors: SourceCollectorRow[]; hosts: Resp['hosts']; onDone: () => void; onCancel: () => void
}) {
  const t = useTranslations('sources')
  const [kind, setKind] = useState<SourceKind>(editing?.kind ?? 'proxmox')
  const [v3, setV3] = useState(editing?.kind === 'snmp' && editing.username !== '')
  const [address, setAddress] = useState(editing?.address ?? '')
  const [username, setUsername] = useState(editing?.username ?? '')
  const [password, setPassword] = useState('')
  const [privPassword, setPrivPassword] = useState('')
  const [writePassword, setWritePassword] = useState('')
  const [authProtocol, setAuthProtocol] = useState('sha')
  const [collectorId, setCollectorId] = useState(collectors[0]?.id ?? '')
  const [hostId, setHostId] = useState(editing?.hostId ?? (hosts.length === 1 ? hosts[0].id : ''))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const token = kind === 'proxmox' && username.includes('!')
  const community = kind === 'snmp' && !v3
  // an exporter is read without a login
  const open = kind === 'exporter'

  const pick = (k: SourceKind) => { setKind(k); setUsername(''); setPassword(''); setError(null) }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError(null)
    try {
      const r = await fetch(`/api/sites/${siteId}/sources${editing ? `/${editing.id}` : ''}`, {
        method: editing ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, address, username: community ? '' : username, password, privPassword: v3 ? privPassword : '', writePassword: community ? writePassword : '', authProtocol, collectorId, hostId }),
      })
      if (r.ok) { onDone(); return }
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      const known = PROBLEMS.find((p) => p === j.error)
      setError(known ? t(`problem.${known}`) : t('problem.unknown'))
    } catch {
      setError(t('problem.unknown'))
    } finally {
      setBusy(false)
    }
  }

  const field = (label: string, input: React.ReactNode, hint?: string) => (
    <label className="block space-y-1 min-w-0">
      <span className="text-xs text-text-muted">{label}</span>
      {input}
      {hint && <span className="block text-xs text-text-muted">{hint}</span>}
    </label>
  )

  return (
    <form onSubmit={(e) => void save(e)} autoComplete="off" className="px-4 py-4 space-y-3">
      {!editing && (
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('what')}>
          {(['proxmox', 'snmp', 'bmc', 'exporter'] as const).map((k) => {
            const Icon = ICON[k]
            return (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => pick(k)}
              className={`flex items-center gap-1.5 text-sm px-3 py-1.5 rounded-md border transition-colors ${kind === k ? 'border-accent/60 text-accent bg-accent/10' : 'border-border text-text-muted hover:text-text-primary'}`}>
              <Icon size={14} />{t(`kind.${k}`)}
            </button>
            )
          })}
        </div>
      )}
      {kind === 'snmp' && (
        <div className="flex gap-4 text-xs text-text-muted">
          {[false, true].map((x) => (
            <label key={String(x)} className="flex items-center gap-1.5 cursor-pointer">
              <input {...NO_VAULT} type="radio" checked={v3 === x} onChange={() => { setV3(x); setPassword('') }} className="accent-[rgb(var(--accent))]" />{t(x ? 'v3' : 'v2')}
            </label>
          ))}
        </div>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 items-start">
        {kind === 'bmc' && field(t('bmcHost'), (
          <select required value={hostId} onChange={(e) => setHostId(e.target.value)} className={INPUT}>
            <option value="" disabled>{t('bmcHostPick')}</option>
            {hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
          </select>))}
        {field(t('address'), <input {...NO_VAULT} required value={address} onChange={(e) => setAddress(e.target.value)} placeholder={{ proxmox: '10.0.0.10', snmp: '10.0.0.2', bmc: '10.0.0.11', exporter: '10.0.0.1:9100' }[kind]} spellCheck={false} className={`${INPUT} font-mono`} />)}
        {!community && !open && field(t('username'), <input {...NO_VAULT} required value={username} onChange={(e) => setUsername(e.target.value)} placeholder={kind === 'proxmox' ? 'cmd@pve' : ''} spellCheck={false} autoComplete="off" className={`${INPUT} font-mono`} />)}
        {!open && field(t(community ? 'community' : token ? 'tokenSecret' : v3 ? 'authPassword' : 'password'),
          <input {...NO_VAULT} required type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className={INPUT} />)}
        {community && field(t('writeCommunity'), <input {...NO_VAULT} type="password" value={writePassword} onChange={(e) => setWritePassword(e.target.value)} autoComplete="new-password" className={INPUT} />, t(editing?.canWrite ? 'writeAgain' : 'writeHint'))}
        {kind === 'snmp' && v3 && <>
          {field(t('authProtocol'), (
            <select value={authProtocol} onChange={(e) => setAuthProtocol(e.target.value)} className={INPUT}>
              <option value="sha">SHA-1</option><option value="sha256">SHA-256</option><option value="md5">MD5</option>
            </select>))}
          {field(t('privPassword'), <input {...NO_VAULT} type="password" value={privPassword} onChange={(e) => setPrivPassword(e.target.value)} autoComplete="new-password" className={INPUT} />, t('privHint'))}
        </>}
        {collectors.length > 1 && field(t('collector'), (
          <select value={collectorId} onChange={(e) => setCollectorId(e.target.value)} className={INPUT}>
            {collectors.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>))}
      </div>
      <p className="text-xs text-text-muted">{t(kind === 'proxmox' ? 'hintProxmox' : kind === 'bmc' ? 'hintBmc' : open ? 'hintExporter' : v3 ? 'hintV3' : 'hintV2')}</p>
      {!open && <p className="text-xs text-text-muted flex items-start gap-1.5"><Lock size={13} className="text-accent mt-0.5 shrink-0" />{t('sealed')}</p>}
      {error && <p role="alert" className="text-xs text-bad">{error}</p>}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className={BTN}>{t('save')}</button>
        <button type="button" onClick={onCancel} className={QUIET}>{t('cancel')}</button>
      </div>
    </form>
  )
}

function Ports({ siteId, id }: { siteId: number; id: string }) {
  const t = useTranslations('sources')
  const [rows, setRows] = useState<PortRow[] | null>(null)
  useEffect(() => {
    let alive = true
    const load = async () => {
      const r = await fetch(`/api/sites/${siteId}/sources/${id}`, { cache: 'no-store' }).catch(() => null)
      if (r?.ok) { const j = (await r.json()) as { ports: PortRow[] }; if (alive) setRows(j.ports) }
    }
    queueMicrotask(() => void load())
    const timer = setInterval(() => void load(), 5000)
    return () => { alive = false; clearInterval(timer) }
  }, [siteId, id])
  if (!rows) return null
  return (
    <div className="mt-3 overflow-x-auto">
      <div className="grid grid-cols-[auto_minmax(6rem,1fr)_auto_auto_auto_auto] gap-x-4 gap-y-1 text-xs min-w-[30rem]">
        {[t('port'), t('portName'), t('link'), '↓', '↑', t('addresses')].map((h, i) => <span key={i} className="text-text-muted">{h}</span>)}
        {rows.map((p) => (
          <Fragment key={p.index}>
            <span className="font-mono text-text-primary flex items-center gap-1.5"><span className={`w-1.5 h-1.5 rounded-full ${p.up ? 'bg-accent' : 'bg-border'}`} />{p.name}</span>
            <span className="text-text-muted truncate">{p.alias}</span>
            <span className="font-mono text-text-muted">{p.off ? t('off') : p.up ? speed(p.mbps) || t('up') : '—'}</span>
            <span className="font-mono text-text-primary tabular-nums">{p.up ? rate(p.rxBps) : ''}</span>
            <span className="font-mono text-text-primary tabular-nums">{p.up ? rate(p.txBps) : ''}</span>
            <span className="font-mono text-text-muted">{p.learned || ''}</span>
          </Fragment>
        ))}
      </div>
    </div>
  )
}
