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
      <div className="glass-card rounded-xl p-6 space-y-3">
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
  const groups = groupByName(records)
  const withProbe = groups.filter(g => probeBy.has(g.name))
  const probesOk = withProbe.filter(g => probeBy.get(g.name)?.ok).length

  return (
    <div className="space-y-4">
      {/* Header row — Domain Registry style */}
      <header className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h2 className="lg-heading text-2xl md:text-3xl text-text-primary mb-1">
            {tu('dns.registryA')} <span className="text-page-accent">{tu('dns.registryB')}</span>
          </h2>
          <p className="text-xs text-text-muted">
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
            className="px-3 py-1.5 rounded-lg text-body flex items-center gap-1.5 border transition-colors bg-page-accent-15 text-page-accent border-page-accent-30 hover:bg-page-accent-15"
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


