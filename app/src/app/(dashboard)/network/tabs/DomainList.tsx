'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import type { ProbesSnapshot, Probe } from '@/lib/collect/collectors/monitoring'
import { Plus, RefreshCw, AlertTriangle, Download } from 'lucide-react'
import RecordModal, { type CfRecord } from './RecordModal'
import DomainCard, { type DomainGroup } from './DomainCard'

// Domain list:
// every fqdn = one DomainCard (./DomainCard.tsx).
// Records of one fqdn are grouped: we show an aggregate.

interface CfZone { id: string; name: string; status: string; paused: boolean; plan?: { name: string } }
interface Resp {
  configured: boolean
  zone?:      CfZone
  records?:   CfRecord[]
  hint?:      string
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


// Internal = a name that resolves only to private addresses (LAN, ZeroTier, CGNAT) and is not proxied by
// Cloudflare: reachable from inside the network only. Everything else is external.
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|127\.|169\.254\.|f[cd][0-9a-f]{2}:|fe80:)/i
type Scope = 'all' | 'external' | 'internal'
function isInternal(g: DomainGroup): boolean {
  const addrs = g.records.filter(r => r.type === 'A' || r.type === 'AAAA')
  return !g.anyProxied && addrs.length > 0 && addrs.length === g.records.filter(r => r.type !== 'TXT').length && addrs.every(r => PRIVATE.test(r.content))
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
  const [scope, setScope] = useState<Scope>('all')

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

  useEffect(() => { queueMicrotask(() => { void fetchAll() }) }, [])   // eslint-disable-line react-hooks/exhaustive-deps

  if (loading) return <div className="text-text-muted text-xs">{tu('dns.loading')}</div>

  if (err) {
    return (
      <div className="glass-card rounded-xl p-4 flex items-center gap-2 text-body text-yellow-400">
        <AlertTriangle size={14} /> {err}
      </div>
    )
  }

  if (!data) return null

  if (!data.configured) {
    return (
      <div className="glass-card rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex items-center gap-2 text-yellow-400">
          <AlertTriangle size={16} />
          <span className="font-medium">{tu('dns.apiNotConfigured')}</span>
        </div>
        <p className="text-text-muted text-xs">{data.hint}</p>
      </div>
    )
  }

  const records = data.records ?? []
  const zone = data.zone
  const allGroups = groupByName(records)
  const internalCount = allGroups.filter(isInternal).length
  const counts: Record<Scope, number> = { all: allGroups.length, external: allGroups.length - internalCount, internal: internalCount }
  const groups = scope === 'all' ? allGroups : allGroups.filter(g => isInternal(g) === (scope === 'internal'))
  const withProbe = groups.filter(g => probeBy.has(g.name))
  const probesOk = withProbe.filter(g => probeBy.get(g.name)?.ok).length

  return (
    <div className="space-y-4">
      {/* Header row — Domain Registry style */}
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="lg-heading text-lg font-semibold text-text-primary mb-1">
            {tu('dns.registryA')} <span className="text-page-accent">{tu('dns.registryB')}</span>
          </h2>
          <p className="text-xs text-text-muted">
            {zone?.name} · {tu('dns.recordsN', { n: records.length })}
            {withProbe.length > 0 && (
              <span className={probesOk === withProbe.length ? 'text-emerald-300' : 'text-rose-300'}>
                {' · '}{tp('summary', { ok: probesOk, total: withProbe.length })}
              </span>
            )}
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={fetchAll}
            disabled={refreshing}
            className="glass-card px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors disabled:opacity-50"
          >
            <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
            {tu('dns.sync')}
          </button>
          <button
            type="button"
            onClick={() => exportConfig(records, zone?.name ?? 'zone')}
            className="glass-card px-3 py-1.5 rounded-lg text-xs flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors"
          >
            <Download size={12} />
            {tu('dns.export')}
          </button>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="px-3 py-1.5 rounded-lg text-body flex items-center gap-1.5 border transition-colors bg-page-accent-15 text-page-accent border-page-accent-30 hover:bg-page-accent-15"
          >
            <Plus size={12} />
            {tu('dns.register')}
          </button>
        </div>
      </header>

      <div role="radiogroup" aria-label={tu('dns.scope')} className="inline-flex rounded-lg border border-border/60 p-0.5 text-xs">
        {(['all', 'external', 'internal'] as const).map(k => (
          <button key={k} type="button" role="radio" aria-checked={scope === k} onClick={() => setScope(k)}
            title={k === 'all' ? undefined : tu(`dns.scopeHint.${k}`)}
            className={`px-3 py-1 rounded-md transition-colors ${scope === k ? 'bg-page-accent-15 text-page-accent' : 'text-text-muted hover:text-text-primary'}`}>
            {tu(`dns.scopes.${k}`)} <span className="tabular-nums opacity-70">{counts[k]}</span>
          </button>
        ))}
      </div>

      {/* Domain cards */}
      {groups.length === 0 ? (
        <div className="glass-card rounded-xl p-10 text-center text-text-muted text-xs">
          {tu(allGroups.length === 0 ? 'dns.noRecords' : 'dns.noneInScope')}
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


