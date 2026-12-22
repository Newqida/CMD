'use client'

// One server's own dashboard. Everything here comes from what the agent reports and from the metrics it
// pushes, told apart by the `cmd_host` label. A server whose exporter is not set up yet shows dashes and
// says what is missing instead of pretending the figures are zero.

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowLeft, MapPin, Server as ServerIcon, Pencil, Check, X, HardDrive, History } from 'lucide-react'
import { usePolling } from '@/lib/usePolling'
import { useRole } from '@/hooks/useRole'
import type { ServerDetail } from '@/lib/agentServers'
import ServerIron, { Chassis, Drives } from './ServerIron'
import AgentPlatformView, { type DashResp } from './AgentPlatformView'
import { useMounted } from '@/lib/useMounted'
import ServerPower from '@/components/dashboard/ServerPower'
import type { PowerControl } from '@/lib/serverPower'

function bytes(b: number | null, dec = 1): string {
  if (b === null || !Number.isFinite(b)) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0, v = b
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(dec)} ${u[i]}`
}
const hhmm = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Tile({ title, value, sub }: { title: string; value: string; sub?: string }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="text-xs text-text-muted mb-1">{title}</div>
      <div className="text-2xl font-mono text-text-primary">{value}</div>
      {sub && <div className="text-xs text-text-muted mt-1">{sub}</div>}
    </div>
  )
}

function Chart({ data, dataKey, color, format }: {
  data: { ts: number; cpu: number | null; mem: number | null }[]
  dataKey: 'cpu' | 'mem'; color: string; format: (v: number) => string
}) {
  const points = data.filter((p) => p[dataKey] !== null)
  if (points.length === 0) return null
  return (
    <ResponsiveContainer width="100%" height={140}>
      <AreaChart data={points} margin={{ top: 4, right: 4, bottom: 0, left: 0 }}>
        <defs>
          <linearGradient id={`g-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.35} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <XAxis dataKey="ts" tickFormatter={hhmm} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} minTickGap={40} />
        <YAxis tickFormatter={format} tick={{ fontSize: 10, fill: 'var(--text-muted)' }} axisLine={false} tickLine={false} width={48} />
        <Tooltip
          labelFormatter={(ts) => hhmm(Number(ts))}
          formatter={(v) => [format(Number(v)), '']}
          contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }} />
        <Area type="monotone" dataKey={dataKey} stroke={color} fill={`url(#g-${dataKey})`} strokeWidth={1.5} isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  )
}

/** Name and location: an admin edits them here, everyone else just reads them. */
function Identity({ s, onSaved }: { s: ServerDetail; onSaved: (patch: { name?: string; site?: string }) => void }) {
  const t = useTranslations('servers')
  const { isAdmin } = useRole()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(s.named ? s.name : '')
  const [location, setLocation] = useState(s.location ?? '')
  const [siteId, setSiteId] = useState<number | ''>(s.siteId ?? '')
  const [runsOn, setRunsOn] = useState(s.runsOnSet)
  // the sites this CMD looks after, loaded when the editor is opened; with one site there is nothing to move
  // a server to, so the field never appears
  const [sites, setSites] = useState<{ id: number; name: string }[]>([])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const openEditor = async () => {
    setEditing(true)
    const r = await fetch('/api/sites', { cache: 'no-store' })
    if (r.ok) setSites(((await r.json()) as { sites: { id: number; name: string }[] }).sites)
  }

  const save = async () => {
    setBusy(true); setFailed(false)
    try {
      const r = await fetch(`/api/agents/${s.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, site: location, ...(siteId === '' ? {} : { siteId }), ...(s.hostChoices.length ? { runsOnId: runsOn || null } : {}) }),
      })
      if (!r.ok) { setFailed(true); return }
      onSaved({ name, site: location })
      setEditing(false)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  if (!editing) {
    return (
      <div className="flex items-center gap-2 flex-wrap">
        <ServerIcon size={18} className="text-accent" />
        <h1 className="text-lg font-medium text-text-primary">{s.name}</h1>
        {s.location && (
          <span className="flex items-center gap-1 text-xs text-text-muted"><MapPin size={12} />{s.location}</span>
        )}
        <Chassis chassis={s.chassis} />
        {s.virt && <span className="text-xs rounded-sm border border-border px-1.5 py-0.5 text-text-muted" title={t('virtHint')}>{t('virt', { v: s.virt.toUpperCase() })}</span>}
        {s.runsOn && s.runsOnName !== null && (
          <Link href={s.runsOn.id === 'platform' ? '/platform' : `/servers/${s.runsOn.id}`} className="flex items-center gap-1 text-xs text-text-muted hover:text-accent"
            title={s.runsOn.how === 'mac' ? t('runsOnMac') : undefined}>
            <ServerIcon size={12} />{t('runsOn')}: {s.runsOnName || t('runsOnPlatform')}{s.runsOn.vmid ? ` · ${s.runsOn.vmid}` : ''}
          </Link>
        )}
        {isAdmin && (
          <button onClick={() => void openEditor()} className="text-text-muted hover:text-accent" title={t('rename')}>
            <Pencil size={14} />
          </button>
        )}
        {/* the real hostname lives here and nowhere else: it is what the agent calls itself */}
        <span className="ml-auto text-xs text-text-muted font-mono">{s.hostname}</span>
      </div>
    )
  }
  const INPUT = 'bg-bg border border-border rounded-sm px-2 py-1 text-sm text-text-primary'
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={s.hostname} className={INPUT} maxLength={80} />
      <input value={location} onChange={(e) => setLocation(e.target.value)} placeholder={t('locationPlaceholder')} className={INPUT} maxLength={80} />
      {s.hostChoices.length > 0 && (
        <select value={runsOn} onChange={(e) => setRunsOn(e.target.value)} className={INPUT} aria-label={t('runsOn')} title={t('runsOn')}>
          <option value="">{t('runsOn')}: {t('runsOnNone')}</option>
          {s.hostChoices.map((h) => <option key={h.id} value={h.id}>{t('runsOn')}: {h.name || t('runsOnPlatform')}</option>)}
        </select>
      )}
      {sites.length > 1 && (
        <select value={siteId} onChange={(e) => setSiteId(e.target.value === '' ? '' : Number(e.target.value))} className={INPUT} aria-label={t('ofSite')}>
          {sites.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      )}
      <button onClick={save} disabled={busy} className="text-accent hover:opacity-80 disabled:opacity-50" title={t('save')}><Check size={16} /></button>
      <button onClick={() => { setEditing(false); setFailed(false) }} className="text-text-muted hover:text-text-primary" title={t('cancel')}><X size={16} /></button>
      {failed && <span className="text-xs text-bad">{t('saveFailed')}</span>}
    </div>
  )
}

/**
 * What the iron did, and when (platform/protocols.md: «важен момент, а не было/стало»). The agent works
 * this out by comparing the snapshot it is about to send with the last one it sent, so the moment belongs
 * to the machine it happened on — not to the hour the hub heard about it.
 *
 * A server that has only ever sent one snapshot has nothing here, and that is said rather than left as an
 * empty box: silence and "nothing happened" must not look the same.
 */
function Events({ events }: { events: ServerDetail['events'] }) {
  const t = useTranslations('servers')
  const te = useTranslations('serverEvents')
  const mounted = useMounted()
  const TONE: Record<string, string> = { bad: 'text-bad', warn: 'text-warn', info: 'text-text-muted' }
  // The kinds CMD has words for. One it does not — a newer agent than this hub — is shown by its own name
  // rather than dropped or called "unknown": the name is still information.
  const WORDS: Record<string, string> = {
    'disk-gone': te('disk-gone'),
    'disk-new': te('disk-new'),
    'disk-health': te('disk-health'),
    'link-down': te('link-down'),
    'link-up': te('link-up'),
    'nic-gone': te('nic-gone'),
    'nic-new': te('nic-new'),
    'chassis-changed': te('chassis-changed'),
  }

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 text-xs text-text-muted mb-3"><History size={14} />{t('events')}</div>
      {events.length === 0 ? (
        <p className="text-xs text-text-muted">{t('noEvents')}</p>
      ) : (
        <ul className="space-y-2">
          {events.map((e) => (
            <li key={e.id} className="text-xs flex gap-3">
              <span className="text-text-muted font-mono shrink-0 w-32">{mounted ? new Date(e.at).toLocaleString() : ''}</span>
              <span className="min-w-0">
                {/* a kind this hub has no words for is shown by its own name: a newer agent is not silenced */}
                <span className={TONE[e.severity] ?? TONE.info}>{WORDS[e.kind] ?? e.kind}</span>
                {' '}
                <span className="text-text-primary font-mono">{e.subject}</span>
                {e.detail && (
                  <span className="text-text-muted"> · {Object.entries(e.detail).map(([k, v]) => `${k} ${v}`).join(', ')}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function ServerDetailView({ initial, initialDash, power }: { initial: ServerDetail; initialDash: DashResp | null; /** null for whoever may not act on this server */ power: PowerControl | null }) {
  const t = useTranslations('servers')
  const [s, setS] = useState(initial)
  // Every server with metrics gets the cards of /platform (AgentPlatformView); a Proxmox host gets them even
  // before its metrics arrive, with the line that connects its Proxmox. The plain tiles are only for a server
  // that reports its iron and nothing else — they would repeat the cards anywhere else.
  const isProxmox = s.filesystems.some((f) => f.mount === '/etc/pve')
  const dashboard = initialDash !== null && (isProxmox || s.metricsSeen)
  const plain = !dashboard
  // dates and times are the browser's: drawn on the server they come out in the server's zone and language, the
  // browser disagrees, and React throws the whole page away and draws it again (error #418) — the flash
  const mounted = useMounted()

  usePolling(async (alive) => {
    const r = await fetch(`/api/servers/${initial.id}`, { cache: 'no-store' })
    if (!r.ok) return
    const data = (await r.json()) as ServerDetail
    if (alive()) setS(data)
  }, 5000, [initial.id])

  const memPct = s.memUsed !== null && s.memTotal ? ((s.memUsed / s.memTotal) * 100).toFixed(0) : null
  const days = s.uptimeSec === null ? null : Math.floor(s.uptimeSec / 86400)

  return (
    <div className="space-y-4">
      <Link href="/" className="inline-flex items-center gap-1.5 text-xs text-text-muted hover:text-accent">
        <ArrowLeft size={14} />{t('back')}
      </Link>

      <Identity s={s} onSaved={(p) => setS({ ...s, name: p.name?.trim() || s.hostname, named: Boolean(p.name?.trim()), location: p.site?.trim() || null })} />

      {/* above everything that goes silent with the server: this is what is needed then */}
      {power && <ServerPower id={s.id} name={s.name} initial={power} />}

      {!s.metricsSeen && (
        <div className="bg-surface border border-border rounded-xl p-4 text-xs text-text-muted">
          {t('noMetrics')}
        </div>
      )}

      {dashboard && <AgentPlatformView serverId={s.id} hostname={s.hostname} isProxmox={isProxmox} initial={initialDash} drives={<Drives s={s} />} />}

      {plain && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile title="CPU" value={s.cpu === null ? '—' : `${s.cpu.toFixed(1)}%`}
          sub={s.threads === null ? undefined : t('threads', { n: s.threads })} />
        <Tile title="RAM" value={s.memUsed === null ? '—' : bytes(s.memUsed)}
          sub={s.memTotal === null ? undefined : `${memPct ?? '—'}% ${t('of')} ${bytes(s.memTotal)}`} />
        <Tile title={t('up')} value={days === null ? '—' : t('days', { n: days })}
          sub={s.load1 === null ? undefined : `${t('load')} ${s.load1.toFixed(2)}`} />
        <Tile title={t('network')}
          value={s.netInBps === null ? '—' : `${bytes(s.netInBps, 0)}/s`}
          sub={s.netOutBps === null ? undefined : `↑ ${bytes(s.netOutBps, 0)}/s`} />
      </div>

      {s.history.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div className="bg-surface border border-border rounded-xl p-4">
            <div className="text-xs text-text-muted mb-2">CPU · 24h</div>
            <Chart data={s.history} dataKey="cpu" color="rgb(var(--accent))" format={(v) => `${v.toFixed(0)}%`} />
          </div>
          <div className="bg-surface border border-border rounded-xl p-4">
            <div className="text-xs text-text-muted mb-2">RAM · 24h</div>
            <Chart data={s.history} dataKey="mem" color="var(--chart-2)" format={(v) => bytes(v, 0)} />
          </div>
        </div>
      )}
      {s.filesystems.length > 0 && (
        <div className="bg-surface border border-border rounded-xl p-4">
          <div className="flex items-center gap-2 text-xs text-text-muted mb-3"><HardDrive size={14} />{t('filesystems')}</div>
          <div className="space-y-2">
            {s.filesystems.map((f) => {
              const pct = f.sizeBytes > 0 ? (f.usedBytes / f.sizeBytes) * 100 : 0
              const tone = pct >= 90 ? 'bg-bad' : pct >= 75 ? 'bg-warn' : 'bg-accent'
              return (
                <div key={f.mount} className="text-xs">
                  <div className="flex justify-between mb-1">
                    <span className="font-mono text-text-primary truncate">{f.mount}</span>
                    <span className="text-text-muted shrink-0">{bytes(f.usedBytes)} / {bytes(f.sizeBytes)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-border/60 overflow-hidden"><div className={`h-full ${tone}`} style={{ width: `${Math.min(100, pct)}%` }} /></div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      <ServerIron s={s} />
      </>}

      <Events events={s.events} />
    </div>
  )
}
