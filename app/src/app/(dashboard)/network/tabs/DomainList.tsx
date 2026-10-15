'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import type { ProbesSnapshot, Probe } from '@/lib/collect/collectors/monitoring'
import {
  Globe, Cloud, ShieldCheck, Router, ShieldOff,
  Plus, Pencil, Trash2, RefreshCw, AlertTriangle, X, Download, MoreVertical,
} from 'lucide-react'

// Domain list:
// every fqdn = a glass card with an accent left border, an icon tile on the left, headline + subtitle,
// 3-col grid (STATUS / RECORDS / TTL).
// Records of one fqdn are grouped: we show an aggregate.

interface CfRecord {
  id:       string
  type:     string
  name:     string
  content:  string
  ttl:      number
  proxied:  boolean
  comment?: string | null
}
interface CfZone { id: string; name: string; status: string; paused: boolean; plan?: { name: string } }
interface Resp {
  configured: boolean
  zone?:      CfZone
  records?:   CfRecord[]
  hint?:      string
}

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX'] as const
type RecordType = typeof RECORD_TYPES[number]

interface DomainGroup {
  name:     string
  records:  CfRecord[]
  typeCount: Record<string, number>
  minTtl:   number
  anyProxied: boolean
  allProxied: boolean
}

function groupByName(records: CfRecord[]): DomainGroup[] {
  const map = new Map<string, CfRecord[]>()
  for (const r of records) {
    const arr = map.get(r.name) ?? []
    arr.push(r); map.set(r.name, arr)
  }
  return Array.from(map.entries()).map(([name, recs]) => {
    const typeCount: Record<string, number> = {}
    let minTtl = Infinity
    let anyProxied = false, allProxied = true
    for (const r of recs) {
      typeCount[r.type] = (typeCount[r.type] ?? 0) + 1
      if (r.ttl !== 1 && r.ttl < minTtl) minTtl = r.ttl
      if (r.proxied) anyProxied = true
      else allProxied = false
    }
    return {
      name, records: recs, typeCount,
      minTtl: minTtl === Infinity ? 1 : minTtl,
      anyProxied, allProxied,
    }
  }).sort((a, b) => a.name.localeCompare(b.name))
}

function domainSubtitle(name: string): string {
  const sub = name.split('.')[0]
  const map: Record<string, string> = {
    'command-center': 'CMD Dashboard',
    'proxmox':        'Hypervisor UI',
    'monitor':        'Grafana',
  }
  return map[sub] ?? 'DNS record group'
}

function domainIcon(g: DomainGroup): { Icon: typeof Globe; palette: 'teal' | 'sky' | 'purple' | 'rose' } {
  if (g.allProxied) return { Icon: ShieldCheck, palette: 'teal' }
  if (g.anyProxied) return { Icon: Cloud,       palette: 'teal' }
  const sub = g.name.split('.')[0]
  if (['proxmox', 'command-center'].includes(sub)) return { Icon: Router, palette: 'sky' }
  return { Icon: Globe, palette: 'sky' }
}

const PALETTE_COLOR: Record<'teal'|'sky'|'purple'|'rose', string> = {
  teal:   'rgb(var(--accent))',
  sky:    'var(--chart-6)',
  purple: 'var(--chart-8)',
  rose:   'rgb(var(--c-bad))',
}

interface Props {
  onCountChange?: (n: number) => void
}

export default function DomainList({ onCountChange }: Props) {
  const tu = useTranslations('ui')
  const tp = useTranslations('network.probe')
  // Blackbox probes per domain: instance = https://<domain>[/…] → key = host name.
  const probesData = useAggEntry<ProbesSnapshot>('normal.probes').data
  const probeBy = new Map<string, Probe>()
  if (probesData && 'probes' in probesData) {
    for (const pr of probesData.probes) {
      const m = /^https?:\/\/([^/:]+)/.exec(pr.target)
      // domain probes only (not IPs); on duplicates the failing one wins — it matters more
      if (m && /[a-z]/i.test(m[1]) && (!probeBy.has(m[1]) || !pr.ok)) probeBy.set(m[1], pr)
    }
  }
  const [data, setData] = useState<Resp | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  const [editing, setEditing] = useState<CfRecord | null>(null)

  const fetchAll = async () => {
    setRefreshing(true)
    try {
      const res = await fetch('/api/cloudflare/dns')
      if (res.status === 403) {
        setErr(tu('dns.adminOnly'))
        setData(null); return
      }
      if (!res.ok) throw new Error(String(res.status))
      const j: Resp = await res.json()
      setData(j); setErr(null)
      onCountChange?.(j.records?.length ?? 0)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setLoading(false); setRefreshing(false)
    }
  }

  useEffect(() => { fetchAll() }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="text-text-muted text-sm">{tu('dns.loading')}</div>

  if (err) {
    return (
      <div className="glass-card rounded-xl p-4 flex items-center gap-2 text-xs text-yellow-400">
        <AlertTriangle size={14} /> {err}
      </div>
    )
  }

  if (!data) return null

  if (!data.configured) {
    return (
      <div className="glass-card rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-yellow-400">
          <AlertTriangle size={16} />
          <span className="font-medium">{tu('dns.apiNotConfigured')}</span>
        </div>
        <p className="text-text-muted text-sm">{data.hint}</p>
      </div>
    )
  }

  const records = data.records ?? []
  const zone = data.zone
  const groups = groupByName(records)
  const withProbe = groups.filter(g => probeBy.has(g.name))
  const probesOk = withProbe.filter(g => probeBy.get(g.name)?.ok).length

  return (
    <div className="space-y-4">
      {/* Header row — Domain Registry style */}
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="lg-heading text-2xl md:text-3xl text-neutral-100 mb-1">
            {tu('dns.registryA')} <span className="text-page-accent">{tu('dns.registryB')}</span>
          </h2>
          <p className="text-sm text-text-muted">
            {zone?.name} · {records.length} records
            {withProbe.length > 0 && (
              <span className={probesOk === withProbe.length ? 'text-emerald-300' : 'text-rose-300'}>
                {' · '}{tp('summary', { ok: probesOk, total: withProbe.length })}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={fetchAll}
            disabled={refreshing}
            className="glass-card px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
          >
            <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
            Sync
          </button>
          <button
            type="button"
            onClick={() => exportConfig(records, zone?.name ?? 'zone')}
            className="glass-card px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors"
          >
            <Download size={11} />
            Export
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 border font-medium transition-colors bg-page-accent-15 text-page-accent border-page-accent-30 hover:bg-page-accent-15"
          >
            <Plus size={11} />
            Register domain
          </button>
        </div>
      </header>

      {/* Domain cards */}
      {groups.length === 0 ? (
        <div className="glass-card rounded-xl p-10 text-center text-text-muted text-xs">
          No DNS records in zone
        </div>
      ) : (
        <div className="space-y-3">
          {groups.map(g => <DomainCard key={g.name} group={g} probe={probeBy.get(g.name) ?? null} onEdit={setEditing} onRefresh={fetchAll} />)}
        </div>
      )}

      {showCreate && <RecordModal onClose={() => setShowCreate(false)} onSaved={() => { setShowCreate(false); fetchAll() }} />}
      {editing && <RecordModal initial={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); fetchAll() }} />}
    </div>
  )
}

// -------------- DomainCard --------------

function DomainCard({ group, probe, onEdit, onRefresh }: {
  group: DomainGroup
  probe: Probe | null
  onEdit: (r: CfRecord) => void
  onRefresh: () => void
}) {
  const tu = useTranslations('ui')
  const [menuOpen, setMenuOpen] = useState(false)
  const [menuPos, setMenuPos] = useState<{ top: number; right: number } | null>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const { Icon, palette } = domainIcon(group)
  const tp = useTranslations('network.probe')

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (rect) {
      setMenuPos({
        top: rect.bottom + 4,
        right: window.innerWidth - rect.right,
      })
    }
    setMenuOpen(true)
  }
  const color = PALETTE_COLOR[palette]

  const recordsSummary = Object.entries(group.typeCount)
    .map(([t, n]) => `${n} ${t}`)
    .join(', ')

  const ttlStr = group.records.every(r => r.ttl === 1) ? 'Auto' : `${group.minTtl}s`

  const primary = group.records[0]
  const isPrimaryEditable = group.records.length === 1

  const del = async () => {
    if (!confirm(`Delete ${primary.type} ${primary.name} → ${primary.content}?`)) return
    setMenuOpen(false)
    const r = await fetch(`/api/cloudflare/dns/${encodeURIComponent(primary.id)}`, { method: 'DELETE' })
    if (r.ok) onRefresh()
    else alert(`Delete failed: ${r.status}`)
  }

  return (
    <div
      className="glass-card rounded-xl p-4 flex flex-col md:flex-row md:items-center gap-6 group transition-all hover:bg-white/5"
      style={{ borderLeft: `4px solid color-mix(in srgb, ${color} 50%, transparent)` }}
    >
      <div className="flex items-center gap-4 min-w-[280px]">
        <div
          className="w-12 h-12 rounded-xl flex items-center justify-center"
          style={{ background: `color-mix(in srgb, ${color} 8%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 20%, transparent)`, color }}
        >
          <Icon size={20} />
        </div>
        <div className="min-w-0">
          <h3 className="lg-heading text-base text-neutral-100 truncate">{group.name}</h3>
          <p className="lg-mono text-[0.6875rem] text-text-muted mt-0.5">{domainSubtitle(group.name)}</p>
        </div>
      </div>

      <div className="flex-1 grid grid-cols-2 md:grid-cols-3 gap-4">
        <div>
          <p className="lg-mono text-[0.6875rem]">{tu('dns.status')}</p>
          <div className="flex items-center gap-2 mt-1">
            <span
              className="w-2 h-2 rounded-full animate-pulse"
              style={{ background: color, boxShadow: `0 0 6px ${color}` }}
            />
            <span className="lg-mono text-[0.75rem]" style={{ color }}>
              {group.anyProxied ? 'PROXIED' : 'DNS ONLY'}
            </span>
          </div>
        </div>
        <div>
          <p className="lg-mono text-[0.6875rem]">{tu('dns.records')}</p>
          <span className="lg-mono text-[0.75rem] text-neutral-200" style={{ textTransform: 'none' }}>{recordsSummary}</span>
        </div>
        {/* Availability — blackbox probe from inside the network (normal.probes collector). Instead of TTL: TTL is almost always Auto. */}
        <div className="hidden md:block" title={probe ? `${tp('hint')} · TTL ${ttlStr}` : `TTL ${ttlStr}`}>
          <p className="lg-mono text-[0.6875rem]">{tu('dns.availability')}</p>
          {probe ? (
            <>
              <div className="flex items-center gap-2 mt-1">
                <span
                  className={`w-2 h-2 rounded-full ${probe.ok ? 'animate-pulse' : ''}`}
                  style={{ background: probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))', boxShadow: `0 0 6px ${probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))'}` }}
                />
                <span className="lg-mono text-[0.75rem]" style={{ color: probe.ok ? 'rgb(var(--c-ok))' : 'rgb(var(--c-bad))', textTransform: 'none' }}>
                  {probe.ok ? tp('up') : tp('down')}
                  {probe.ok && probe.durationSec !== null ? ` · ${Math.round(probe.durationSec * 1000)} ms` : ''}
                  {!probe.ok && probe.httpStatus ? ` · ${tp('http', { code: probe.httpStatus })}` : ''}
                </span>
              </div>
              <p className="lg-mono text-[0.6875rem] text-text-muted mt-0.5" style={{ textTransform: 'none' }}>
                {probe.sslDaysLeft !== null && (
                  <span className={probe.sslDaysLeft < 7 ? 'text-rose-300' : probe.sslDaysLeft < 21 ? 'text-amber-300' : ''}>
                    {tp('ssl', { d: probe.sslDaysLeft })}
                  </span>
                )}
                {probe.sslDaysLeft !== null && probe.avail24h !== null ? ' · ' : ''}
                {probe.avail24h !== null && (
                  <span className={probe.avail24h < 0.99 ? 'text-rose-300' : ''}>
                    {tp('day', { p: (probe.avail24h * 100).toFixed(probe.avail24h === 1 ? 0 : 2) })}
                  </span>
                )}
              </p>
            </>
          ) : (
            <span className="lg-mono text-[0.75rem] text-neutral-500" style={{ textTransform: 'none' }}>{tp('none')}</span>
          )}
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        {isPrimaryEditable && (
          <button
            onClick={() => onEdit(primary)}
            className="p-2 rounded-lg text-text-muted hover:text-page-accent hover:bg-white/5 transition-colors"
            title={tu('edit')}
          >
            <Pencil size={14} />
          </button>
        )}
        <div>
          <button
            ref={triggerRef}
            onClick={() => menuOpen ? setMenuOpen(false) : openMenu()}
            className="p-2 rounded-lg text-text-muted hover:text-page-accent hover:bg-white/5 transition-colors"
          >
            <MoreVertical size={14} />
          </button>
          {menuOpen && menuPos && typeof document !== 'undefined' && createPortal(
            <>
              {/* Backdrop: clicking outside closes the menu. z-[9998], the menu is z-[9999]. */}
              <div className="fixed inset-0 z-[9998]" onClick={() => setMenuOpen(false)} />
              <div
                className="fixed z-[9999] glass-card rounded-lg py-1 min-w-[180px] shadow-2xl"
                style={{
                  top: menuPos.top,
                  right: menuPos.right,
                  background: 'rgba(20, 24, 32, 0.92)',
                  backdropFilter: 'blur(24px)',
                }}
              >
                {group.records.map(r => (
                  <button
                    key={r.id}
                    onClick={() => { setMenuOpen(false); onEdit(r) }}
                    className="w-full text-left px-3 py-1.5 text-xs text-neutral-300 hover:bg-white/5 flex items-center gap-2"
                  >
                    <Pencil size={11} /> Edit {r.type}
                  </button>
                ))}
                {isPrimaryEditable && (
                  <button
                    onClick={del}
                    className="w-full text-left px-3 py-1.5 text-xs text-rose-400 hover:bg-white/5 flex items-center gap-2"
                  >
                    <Trash2 size={11} /> Delete record
                  </button>
                )}
              </div>
            </>,
            document.body,
          )}
        </div>
      </div>
    </div>
  )
}

// -------------- Export --------------

function exportConfig(records: CfRecord[], zoneName: string) {
  const payload = { zone: zoneName, exportedAt: new Date().toISOString(), records }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${zoneName}-dns-${new Date().toISOString().slice(0, 10)}.json`
  document.body.appendChild(a); a.click()
  a.remove(); URL.revokeObjectURL(url)
}

// -------------- RecordModal (moved from DomainRecords) --------------

function RecordModal({ initial, onClose, onSaved }: { initial?: CfRecord; onClose: () => void; onSaved: () => void }) {
  const tu = useTranslations('ui')
  const [type, setType] = useState<RecordType>((initial?.type as RecordType) ?? 'A')
  const [name, setName] = useState(initial?.name ?? '')
  const [content, setContent] = useState(initial?.content ?? '')
  const [ttl, setTtl] = useState<number>(initial?.ttl ?? 1)
  const [proxied, setProxied] = useState(initial?.proxied ?? false)
  const [comment, setComment] = useState(initial?.comment ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const isEdit = !!initial

  const submit = async () => {
    setBusy(true); setErr(null)
    try {
      const url = isEdit ? `/api/cloudflare/dns/${encodeURIComponent(initial.id)}` : '/api/cloudflare/dns'
      const method = isEdit ? 'PATCH' : 'POST'
      const r = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type, name, content, ttl, proxied: isProxiable(type) ? proxied : false, comment: comment || undefined }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
      onSaved()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="glass-card rounded-2xl p-6 max-w-lg w-full space-y-4" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="lg-heading text-lg text-neutral-100 flex items-center gap-2">
            {isEdit ? <Pencil size={16} className="text-page-accent" /> : <Plus size={16} className="text-page-accent" />}
            {isEdit ? 'Edit DNS record' : 'New DNS record'}
          </h2>
          <button onClick={onClose} className="text-text-muted hover:text-neutral-100"><X size={16} /></button>
        </div>

        <div className="grid grid-cols-4 gap-3">
          <label className="block col-span-1">
            <span className="input-label">{tu('dns.type')}</span>
            <select value={type} onChange={e => setType(e.target.value as RecordType)} className="input-field font-mono">
              {RECORD_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="block col-span-3">
            <span className="input-label">{tu('dns.name')}</span>
            <input value={name} onChange={e => setName(e.target.value)} placeholder="subdomain.example.com" className="input-field font-mono" />
          </label>
        </div>

        <label className="block">
          <span className="input-label">{tu('dns.content')}</span>
          <input value={content} onChange={e => setContent(e.target.value)} placeholder={contentPlaceholder(type)} className="input-field font-mono" />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="input-label">TTL</span>
            <select value={ttl} onChange={e => setTtl(parseInt(e.target.value))} className="input-field font-mono">
              <option value={1}>{tu('dns.auto')}</option>
              <option value={60}>1 min</option>
              <option value={300}>5 min</option>
              <option value={3600}>1 hour</option>
              <option value={86400}>1 day</option>
            </select>
          </label>
          {isProxiable(type) && (
            <label className="flex items-center gap-2 self-end pb-2 cursor-pointer">
              <input type="checkbox" checked={proxied} onChange={e => setProxied(e.target.checked)} className="accent-current text-page-accent" />
              <span className="text-sm text-neutral-200 flex items-center gap-1">
                {proxied
                  ? <ShieldCheck size={13} className="text-page-accent" />
                  : <ShieldOff size={13} className="text-text-muted" />}
                Proxy through Cloudflare
              </span>
            </label>
          )}
        </div>

        <label className="block">
          <span className="input-label">{tu('dns.commentOpt')}</span>
          <input value={comment ?? ''} onChange={e => setComment(e.target.value)} className="input-field" placeholder={tu('dns.commentPh')} />
        </label>

        {err && (
          <div className="text-xs text-rose-400 flex items-start gap-1">
            <AlertTriangle size={12} className="mt-0.5 shrink-0" />
            <span className="break-all">{err}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-2">
          <button onClick={onClose} className="text-xs px-3 py-2 rounded text-text-muted hover:text-neutral-100">cancel</button>
          <button
            onClick={submit}
            disabled={busy || !name || !content}
            className="text-xs px-4 py-2 rounded-lg font-medium border bg-page-accent-15 text-page-accent border-page-accent-30 disabled:opacity-50 flex items-center gap-1.5"
          >
            {busy ? '…' : isEdit ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  )
}

function isProxiable(t: string): boolean { return t === 'A' || t === 'AAAA' || t === 'CNAME' }
function contentPlaceholder(t: RecordType): string {
  switch (t) {
    case 'A':     return '203.0.113.10'
    case 'AAAA':  return '2001:db8::1'
    case 'CNAME': return 'target.example.com'
    case 'TXT':   return 'v=spf1 include:_spf.google.com ~all'
    case 'MX':    return '10 mail.example.com'
  }
}
