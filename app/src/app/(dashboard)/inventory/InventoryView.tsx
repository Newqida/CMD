'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { Camera, Server, HardDrive, Network, Box, Package, AlertTriangle, RefreshCw, GitCompare, Plus, Minus, ArrowRight } from 'lucide-react'

interface HostSummary {
  hostname:   string
  capturedAt: string
  ageSec:     number
  bytes:      number
}

interface Blockdev {
  name: string; size?: string; type?: string; fstype?: string
  mountpoint?: string | null; model?: string | null; serial?: string | null
}
interface Zpool { name: string; size: string; alloc: string; free: string; health: string }
interface Iface { name: string; mac: string; mtu: number; type: string; state: string }
interface ProxmoxVM { vmid: number; type: string; status: string; name: string }
interface DockerCt { name: string; image: string; status: string }

interface Snapshot {
  version:    number
  capturedAt: string
  host: {
    hostname: string
    os:       { id: string; version: string }
    kernel:   string
    uptimeSec: number
    loadavg:  number[]
    cpu:      { model: string; cores: number }
    memory:   { totalKb: number; availKb: number }
  }
  storage:  { blockDevices: Blockdev[]; zfsPools: Zpool[] }
  network:  { interfaces: Iface[] }
  proxmox:  { vms: ProxmoxVM[] }
  services: { systemdEnabled: string[] }
  docker:   { containers: DockerCt[] }
}

function formatAge(sec: number): string {
  if (sec < 60) return 'just now'
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`
  return `${Math.floor(sec / 86400)}d ago`
}

function formatMem(kb: number): string {
  const gb = kb / 1024 / 1024
  return `${gb.toFixed(1)} GB`
}

export default function InventoryView() {
  const tu = useTranslations('ui')
  const [hosts, setHosts] = useState<HostSummary[] | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [snap, setSnap] = useState<Snapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)

  const loadHosts = async () => {
    setRefreshing(true)
    try {
      const res = await fetch('/api/sync/snapshot')
      if (!res.ok) throw new Error(String(res.status))
      const j = await res.json()
      setHosts(j.hosts ?? [])
      setErr(null)
      // Auto-select the first one if nothing is selected.
      if (!selected && j.hosts?.length) setSelected(j.hosts[0].hostname)
    } catch (e) {
      setErr((e as Error).message)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    loadHosts()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (!selected) return
    let cancelled = false
    const fetchSnap = async () => {
      try {
        const res = await fetch(`/api/sync/snapshot?host=${encodeURIComponent(selected)}`)
        if (!res.ok) throw new Error(String(res.status))
        const j = await res.json()
        if (!cancelled) setSnap(j)
      } catch {
        if (!cancelled) setSnap(null)
      }
    }
    fetchSnap()
    return () => { cancelled = true }
  }, [selected])

  if (loading) {
    return <div className="text-text-muted text-xs">{tu('inv.loadingList')}</div>
  }

  if (err || !hosts) {
    return (
      <div className="bg-surface border border-yellow-400/40 rounded-xl p-4 flex items-center gap-2 text-body text-yellow-400">
        <AlertTriangle size={14} /> {err ?? 'API unreachable'}
      </div>
    )
  }

  if (hosts.length === 0) {
    return (
      <div className="bg-surface border border-border rounded-xl p-6 space-y-3">
        <div className="flex items-center gap-2 text-yellow-400">
          <Camera size={16} />
          <span className="font-medium">{tu('inv.none')}</span>
        </div>
        <div className="text-text-muted text-xs space-y-2">
          <p>{tu('inv.fromA')} <span className="font-mono">sync-to-cmd.sh</span> {tu('inv.fromB')}</p>
          <p>{tu('inv.check')}</p>
          <pre className="bg-background rounded p-3 text-body overflow-x-auto">{`ssh gateway 'ssh proxmox systemctl status cmd-sync.timer'
ssh gateway 'ssh proxmox /usr/local/bin/sync-to-cmd.sh --dry-run'`}</pre>
        </div>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Host selector + refresh */}
      <div className="bg-surface border border-border rounded-xl px-4 py-3 flex items-center gap-3 flex-wrap">
        <span className="text-text-muted text-xs">{tu('inv.hosts')}</span>
        <div className="flex flex-wrap gap-2 flex-1">
          {hosts.map(h => {
            const active = selected === h.hostname
            const stale = h.ageSec > 7200
            return (
              <button
                key={h.hostname}
                type="button"
                onClick={() => setSelected(h.hostname)}
                className={`text-body px-3 py-1 rounded border transition-colors ${
                  active
                    ? 'bg-accent/10 text-accent border-accent/40'
                    : 'text-text-muted border-border hover:text-text-primary'
                }`}
              >
                <span className="font-mono">{h.hostname}</span>
                <span className={`ml-2 text-body ${stale ? 'text-yellow-400' : 'text-text-muted/60'}`}>
                  {formatAge(h.ageSec)}
                </span>
              </button>
            )
          })}
        </div>
        <button
          type="button"
          onClick={loadHosts}
          disabled={refreshing}
          className="text-xs text-text-muted hover:text-text-primary transition-colors flex items-center gap-1 disabled:opacity-50"
        >
          <RefreshCw size={11} className={refreshing ? 'animate-spin' : ''} />
          {tu('inv.refresh')}
        </button>
      </div>

      {/* Diff view — comparison with the previous snapshot (previous → latest). Only when
          there are at least 2 snapshots. */}
      {selected && <DiffPanel host={selected} />}

      {/* Snapshot detail */}
      {snap ? (
        <SnapshotDetail snap={snap} />
      ) : (
        <div className="text-text-muted text-xs">{tu('inv.loadingOne')}</div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// DiffPanel — previous → latest snapshot diff. Collapsed when there are 0 changes.
// ---------------------------------------------------------------------------

interface DiffResp {
  host: string
  from: { capturedAt: string; kind: string; ts: string | null }
  to:   { capturedAt: string; kind: string; ts: string | null }
  totalChanges: number
  services: { added: string[]; removed: string[] }
  docker:   { added: Array<{ name: string; image: string; status: string }>
              removed: Array<{ name: string; image: string; status: string }> }
  vms:      { added: Array<{ vmid: number; name: string; status: string; type: string }>
              removed: Array<{ vmid: number; name: string; status: string; type: string }>
              changed: Array<{ key: string; from: string; to: string; item: { name: string; vmid: number } }> }
  network:  { added: Array<{ name: string }>; removed: Array<{ name: string }> }
  zfsPools: { added: Array<{ name: string; health: string }>
              removed: Array<{ name: string; health: string }>
              healthChanged: Array<{ key: string; from: string; to: string }> }
  host_:    { changed: Array<{ field: string; from: string; to: string }> }
}

interface HistoryItem { timestamp: string; file: string; bytes: number }

function DiffPanel({ host }: { host: string }) {
  const tu = useTranslations('ui')
  const [diff, setDiff] = useState<DiffResp | null>(null)
  const [expanded, setExpanded] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const [history, setHistory] = useState<HistoryItem[]>([])
  const [fromKey, setFromKey] = useState<string>('previous')  // 'previous' | ISO ts
  const [toKey,   setToKey]   = useState<string>('latest')    // 'latest'   | ISO ts

  // Load the list of historical snapshots for the selectors.
  useEffect(() => {
    let cancelled = false
    setHistory([])
    setFromKey('previous')
    setToKey('latest')
    const fetchHistory = async () => {
      try {
        const res = await fetch(`/api/sync/snapshot?host=${encodeURIComponent(host)}&history=1`)
        if (!res.ok) return
        const j = await res.json()
        if (!cancelled) setHistory(j.history ?? [])
      } catch { /* silent */ }
    }
    fetchHistory()
    return () => { cancelled = true }
  }, [host])

  useEffect(() => {
    let cancelled = false
    setDiff(null)
    setErr(null)
    const fetchDiff = async () => {
      try {
        const url = `/api/sync/diff?host=${encodeURIComponent(host)}&from=${encodeURIComponent(fromKey)}&to=${encodeURIComponent(toKey)}`
        const res = await fetch(url)
        if (res.status === 404) {
          if (!cancelled) { setErr(null); setDiff(null) }
          return
        }
        if (!res.ok) throw new Error(String(res.status))
        const j: DiffResp = await res.json()
        if (!cancelled) setDiff(j)
      } catch (e) {
        if (!cancelled) setErr((e as Error).message)
      }
    }
    fetchDiff()
    return () => { cancelled = true }
  }, [host, fromKey, toKey])

  if (err) {
    return (
      <div className="bg-surface border border-yellow-400/40 rounded-xl p-3 flex items-center gap-2 text-body text-yellow-400">
        <AlertTriangle size={13} /> {tu('inv.diffErr', { e: err })}
      </div>
    )
  }
  if (!diff && history.length < 2) return null  // fewer than 2 snapshots — nothing to compare

  const nothing = diff ? diff.totalChanges === 0 : true
  const tone = nothing ? 'border-border' : 'border-accent/40'

  // Selector options. 'previous'/'latest' are special labels; the rest are timestamps.
  const fromOptions: Array<{ v: string; l: string }> = [
    { v: 'previous', l: tu('inv.previous') },
    ...history.map(h => ({ v: h.timestamp, l: new Date(h.timestamp).toLocaleString() })),
  ]
  const toOptions: Array<{ v: string; l: string }> = [
    { v: 'latest', l: tu('inv.latest') },
    ...history.map(h => ({ v: h.timestamp, l: new Date(h.timestamp).toLocaleString() })),
  ]

  return (
    <div className={`bg-surface border ${tone} rounded-xl overflow-hidden`}>
      <div className="px-4 py-3 flex items-center gap-3 flex-wrap">
        <GitCompare size={13} className={nothing ? 'text-text-muted' : 'text-accent'} />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {tu('inv.diff')}
        </span>

        <div className="flex items-center gap-1 text-body">
          <select
            value={fromKey}
            onChange={e => setFromKey(e.target.value)}
            className="bg-background border border-border rounded px-2 py-1 text-body text-text-primary focus:outline-none focus:border-accent/50"
            title={tu('inv.cmpFrom')}
          >
            {fromOptions.map(o => (
              <option key={o.v} value={o.v}>{o.l}</option>
            ))}
          </select>
          <ArrowRight size={11} className="text-text-muted/60 text-xs" />
          <select
            value={toKey}
            onChange={e => setToKey(e.target.value)}
            className="bg-background border border-border rounded px-2 py-1 text-body text-text-primary focus:outline-none focus:border-accent/50"
            title={tu('inv.cmpTo')}
          >
            {toOptions.map(o => (
              <option key={o.v} value={o.v}>{o.l}</option>
            ))}
          </select>
        </div>

        {diff && (
          <span className="text-text-muted/60 text-xs">
            {new Date(diff.from.capturedAt).toLocaleTimeString()} → {new Date(diff.to.capturedAt).toLocaleTimeString()}
          </span>
        )}
        <div className="ml-auto flex items-center gap-3 text-body">
          {!diff ? (
            <span className="text-text-muted text-xs">{tu('inv.loadingLc')}</span>
          ) : nothing ? (
            <span className="text-text-muted text-xs">{tu('inv.noChanges')}</span>
          ) : (
            <span className="text-accent font-medium">
              {diff.totalChanges} change{diff.totalChanges === 1 ? '' : 's'}
            </span>
          )}
          {diff && !nothing && (
            <button
              type="button"
              onClick={() => setExpanded(v => !v)}
              className="text-text-muted/70 hover:text-text-primary transition-colors flex items-center gap-1 text-xs"
              aria-expanded={expanded}
            >
              <span>{expanded ? tu('inv.hide') : tu('inv.show')}</span>
              <ArrowRight size={11} className={`transition-transform ${expanded ? 'rotate-90' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {expanded && !nothing && diff && (
        <div className="border-t border-border divide-y divide-border/60">
          {diff.services.added.length > 0 && (
            <DiffRow icon="+" label={tu('inv.svcOn')} tone="add" items={diff.services.added} />
          )}
          {diff.services.removed.length > 0 && (
            <DiffRow icon="-" label={tu('inv.svcOff')} tone="remove" items={diff.services.removed} />
          )}
          {diff.docker.added.length > 0 && (
            <DiffRow icon="+" label={tu('inv.ctAdd')} tone="add" items={diff.docker.added.map(c => `${c.name} (${c.image})`)} />
          )}
          {diff.docker.removed.length > 0 && (
            <DiffRow icon="-" label={tu('inv.ctDel')} tone="remove" items={diff.docker.removed.map(c => c.name)} />
          )}
          {diff.vms.added.length > 0 && (
            <DiffRow icon="+" label={tu('inv.vmAdd')} tone="add" items={diff.vms.added.map(v => `${v.vmid} ${v.name}`)} />
          )}
          {diff.vms.removed.length > 0 && (
            <DiffRow icon="-" label={tu('inv.vmDel')} tone="remove" items={diff.vms.removed.map(v => `${v.vmid} ${v.name}`)} />
          )}
          {diff.vms.changed.length > 0 && (
            <div className="px-4 py-2 text-body">
              <div className="text-text-muted mb-1 text-xs">{tu('inv.vmStatus')}</div>
              {diff.vms.changed.map(c => (
                <div key={c.key} className="font-mono flex items-center gap-2 py-0.5">
                  <span className="text-text-primary w-32 truncate">{c.item.vmid} {c.item.name}</span>
                  <span className="text-text-muted text-xs">{c.from}</span>
                  <ArrowRight size={10} className="text-text-muted/60 text-xs" />
                  <span className={c.to === 'running' ? 'text-accent' : 'text-yellow-400'}>{c.to}</span>
                </div>
              ))}
            </div>
          )}
          {diff.network.added.length > 0 && (
            <DiffRow icon="+" label={tu('inv.ifUp')} tone="add" items={diff.network.added.map(i => i.name)} />
          )}
          {diff.network.removed.length > 0 && (
            <DiffRow icon="-" label={tu('inv.ifDown')} tone="remove" items={diff.network.removed.map(i => i.name)} />
          )}
          {diff.zfsPools.healthChanged.length > 0 && (
            <div className="px-4 py-2 text-body">
              <div className="text-text-muted mb-1 text-xs">{tu('inv.zfsChanged')}</div>
              {diff.zfsPools.healthChanged.map(c => (
                <div key={c.key} className="font-mono flex items-center gap-2 py-0.5">
                  <span className="text-text-primary w-24">{c.key}</span>
                  <span className="text-text-muted text-xs">{c.from}</span>
                  <ArrowRight size={10} className="text-text-muted/60 text-xs" />
                  <span className={c.to === 'ONLINE' ? 'text-accent' : 'text-red-400'}>{c.to}</span>
                </div>
              ))}
            </div>
          )}
          {diff.host_.changed.length > 0 && (
            <div className="px-4 py-2 text-body">
              <div className="text-text-muted mb-1 text-xs">{tu('inv.hostChanged')}</div>
              {diff.host_.changed.map(c => (
                <div key={c.field} className="font-mono flex items-baseline gap-2 py-0.5">
                  <span className="text-text-muted w-24 text-xs">{c.field}</span>
                  <span className="text-text-muted/70 truncate max-w-[200px] text-xs">{c.from}</span>
                  <ArrowRight size={10} className="text-text-muted/60 shrink-0 text-xs" />
                  <span className="text-accent truncate">{c.to}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function DiffRow({ icon, label, tone, items }: {
  icon: '+' | '-'
  label: string
  tone: 'add' | 'remove'
  items: string[]
}) {
  const Icon = icon === '+' ? Plus : Minus
  const color = tone === 'add' ? 'text-accent' : 'text-red-400'
  return (
    <div className="px-4 py-2 text-body">
      <div className={`flex items-center gap-1 mb-1 ${color}`}>
        <Icon size={11} />
        <span className="text-text-muted text-xs">{label}</span>
        <span className="text-text-muted/60 text-xs">({items.length})</span>
      </div>
      <div className="pl-4 space-y-0.5 font-mono">
        {items.map((v, i) => (
          <div key={i} className="text-text-primary truncate">{v}</div>
        ))}
      </div>
    </div>
  )
}

// The inventory shows only what other pages do not: the host "passport" (versions, models),
// disk serial numbers, interface MAC addresses and installed software (systemd services, Docker images).
// Live values (uptime, load, memory use, pool state, CT/VM status) were removed —
// they are on Dashboard and Infrastructure. What changed between snapshots — DiffPanel above.
function SnapshotDetail({ snap }: { snap: Snapshot }) {
  const tu = useTranslations('ui')
  const [q, setQ] = useState('')
  const disks = snap.storage.blockDevices.filter(d => (d.type ?? 'disk') === 'disk')
  const needle = q.trim().toLowerCase()
  const services = [...snap.services.systemdEnabled].sort().filter(x => !needle || x.toLowerCase().includes(needle))
  const th = 'text-left font-normal text-text-muted/70 pb-1.5 pr-3'
  return (
    <div className="space-y-4">
      {/* passport */}
      <Section title={tu('inv.passport')} icon={<Server size={13} />}>
        <Grid>
          <Kv k="Hostname" v={snap.host.hostname} />
          <Kv k="OS" v={`${snap.host.os.id} ${snap.host.os.version}`} />
          <Kv k={tu('inv.kernel')} v={snap.host.kernel} />
          <Kv k="CPU" v={`${snap.host.cpu.model} · ${snap.host.cpu.cores}`} />
          <Kv k={tu('inv.memory')} v={formatMem(snap.host.memory.totalKb)} />
          <Kv k={tu('inv.captured')} v={new Date(snap.capturedAt).toLocaleString()} />
        </Grid>
      </Section>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* disks: model and serial number — useful for replacement and warranty */}
        <Section title={tu('inv.disksN', { n: disks.length })} icon={<HardDrive size={13} />}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
              <thead><tr>
                <th className={th}>{tu('inv.device')}</th><th className={th}>{tu('inv.size')}</th>
                <th className={th}>{tu('inv.model')}</th><th className={th}>{tu('inv.serial')}</th>
              </tr></thead>
              <tbody>
                {disks.map(d => (
                  <tr key={d.name} className="border-t border-border/30">
                    <td className="py-1 pr-3 text-text-primary">{d.name}</td>
                    <td className="py-1 pr-3 text-text-muted whitespace-nowrap text-xs">{d.size ?? '—'}</td>
                    <td className="py-1 pr-3 text-text-muted text-xs">{d.model ?? '—'}</td>
                    <td className="py-1 text-text-primary select-all">{d.serial ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        {/* network interfaces: MAC and MTU */}
        <Section title={tu('inv.ifacesN', { n: snap.network.interfaces.length })} icon={<Network size={13} />}>
          <div className="overflow-x-auto">
            <table className="w-full text-xs font-mono">
              <thead><tr>
                <th className={th}>{tu('inv.iface')}</th><th className={th}>MAC</th><th className={th}>MTU</th><th className={th}>{tu('inv.type')}</th>
              </tr></thead>
              <tbody>
                {snap.network.interfaces.map(i => (
                  <tr key={i.name} className="border-t border-border/30">
                    <td className="py-1 pr-3 text-text-primary">{i.name}</td>
                    <td className="py-1 pr-3 text-text-muted select-all text-xs">{i.mac}</td>
                    <td className="py-1 pr-3 text-text-muted text-xs">{i.mtu}</td>
                    <td className="py-1 text-text-muted/70 text-xs">{i.type}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      {/* installed software */}
      <Section title={tu('inv.svcN', { n: snap.services.systemdEnabled.length })} icon={<Package size={13} />}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder={tu('inv.search')}
          className="mb-3 w-full max-w-xs rounded-md border border-border bg-background px-2.5 py-1.5 text-body text-text-primary placeholder:text-text-muted/50 focus:border-accent/60 focus:outline-none" />
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-0.5">
          {services.map(x => <div key={x} className="text-xs font-mono text-text-muted truncate">{x}</div>)}
        </div>
        {services.length === 0 && <div className="text-xs text-text-muted">{tu('inv.nothing')}</div>}
      </Section>

      {snap.docker.containers.length > 0 && (
        <Section title={tu('inv.dockerN', { n: snap.docker.containers.length })} icon={<Box size={13} />}>
          <div className="space-y-1">
            {snap.docker.containers.map(c => (
              <div key={c.name} className="text-body font-mono flex items-center gap-3">
                <span className="text-text-primary w-40 truncate">{c.name}</span>
                <span className="text-text-muted truncate flex-1 text-xs">{c.image}</span>
              </div>
            ))}
          </div>
        </Section>
      )}
    </div>
  )
}

function Section({ title, icon, children, collapsible }: {
  title: string
  icon:  React.ReactNode
  children: React.ReactNode
  collapsible?: boolean
}) {
  if (collapsible) {
    return (
      <details className="bg-surface border border-border rounded-xl overflow-hidden group">
        <summary className="px-4 py-3 cursor-pointer list-none flex items-center gap-2 hover:bg-hover/5 transition-colors">
          <span className="text-text-muted text-xs">{icon}</span>
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{title}</span>
          <span className="ml-auto text-text-muted/60 text-xs group-open:rotate-180 transition-transform">▾</span>
        </summary>
        <div className="px-4 py-3 border-t border-border">{children}</div>
      </details>
    )
  }
  return (
    <div className="bg-surface border border-border rounded-xl overflow-hidden">
      <div className="px-4 py-3 flex items-center gap-2">
        <span className="text-text-muted text-xs">{icon}</span>
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{title}</span>
      </div>
      <div className="px-4 py-3 border-t border-border">{children}</div>
    </div>
  )
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1">{children}</div>
}

function Kv({ k, v }: { k: string; v: string }) {
  return (
    <div className="text-body flex items-baseline gap-2 border-b border-border/30 py-1">
      <span className="text-text-muted/70 w-24 text-xs">{k}</span>
      <span className="text-text-primary font-mono truncate flex-1">{v}</span>
    </div>
  )
}
