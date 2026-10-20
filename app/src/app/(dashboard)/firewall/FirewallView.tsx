'use client'

import InfoHint from '@/components/InfoHint'
import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { Shield, ShieldAlert, RefreshCw, Plus, Trash2, AlertTriangle, FileText, ListChecks, Ban, Settings2, Radar } from 'lucide-react'
import CustomRulesTab from './CustomRulesTab'
import EventsPanel from './EventsPanel'

type Tab = 'events' | 'live' | 'scripts' | 'banlist' | 'custom'

export default function FirewallView() {
  const tu = useTranslations('ui')
  const [tab, setTab] = useState<Tab>('events')
  const [err, setErr] = useState<string | null>(null)

  return (
    <div className="space-y-4">
      {err && (
        <div className="rounded-sm border border-amber-500/40 bg-amber-500/10 p-3 text-body text-amber-200 flex gap-2 items-start">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{err}</span>
        </div>
      )}

      <div className="flex gap-1 border-b border-hover/10">
        <TabButton active={tab === 'events'}  onClick={() => setTab('events')}  icon={<Radar size={14} />}>{tu('fw.tabEvents')}</TabButton>
        <TabButton active={tab === 'live'}    onClick={() => setTab('live')}    icon={<ListChecks size={14} />}>{tu('fw.tabLive')}</TabButton>
        <TabButton active={tab === 'scripts'} onClick={() => setTab('scripts')} icon={<FileText  size={14} />}>{tu('fw.tabScripts')}</TabButton>
        <TabButton active={tab === 'banlist'} onClick={() => setTab('banlist')} icon={<Ban       size={14} />}>{tu('fw.tabBanlist')}</TabButton>
        <TabButton active={tab === 'custom'}  onClick={() => setTab('custom')}  icon={<Settings2 size={14} />}>{tu('fw.tabCustom')}</TabButton>
      </div>

      {tab === 'events'  && <EventsPanel  onError={setErr} />}
      {tab === 'live'    && <LivePanel    onError={setErr} />}
      {tab === 'scripts' && <ScriptsPanel onError={setErr} />}
      {tab === 'banlist' && <BanlistPanel onError={setErr} />}
      {tab === 'custom'  && <CustomRulesTab />}
    </div>
  )
}

function TabButton({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`px-3 py-2 text-body flex items-center gap-2 border-b-2 -mb-px transition-colors ${
        active
          ? 'border-emerald-400 text-emerald-300'
          : 'border-transparent text-text-muted hover:text-text-primary'
      }`}
    >
      {icon}
      {children}
    </button>
  )
}

// ---------------- Live rules ----------------

interface LiveSection { title: string; body: string }

function parseLive(raw: string): LiveSection[] {
  // Wrapper's output separates chains with "=== <name> ===" — split on that marker.
  const parts = raw.split(/\n?===\s+(.+?)\s+===\n/)
  const out: LiveSection[] = []
  // parts[0] — prefix (usually empty), then title and body alternate.
  for (let i = 1; i < parts.length; i += 2) {
    out.push({ title: parts[i], body: (parts[i + 1] || '').trim() })
  }
  return out
}

function LivePanel({ onError }: { onError: (e: string | null) => void }) {
  const tu = useTranslations('ui')
  const [sections, setSections] = useState<LiveSection[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const load = async () => {
    setRefreshing(true)
    try {
      const r = await fetch('/api/firewall/live')
      if (r.status === 403) throw new Error(tu('adminOnly'))
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = await r.json()
      setSections(parseLive(j.raw || ''))
      onError(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { queueMicrotask(() => { void load() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-body text-text-muted">
        <Shield size={16} className="text-emerald-400" />
        <InfoHint text={tu('fw.liveNote')} />
        <button
          onClick={load}
          disabled={refreshing}
          className="ml-auto inline-flex items-center gap-1.5 px-2 py-1 rounded-sm bg-hover/5 hover:bg-hover/10 text-body disabled:opacity-50"
        >
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          {tu('refresh')}
        </button>
      </div>

      {loading ? (
        <div className="text-text-muted text-body">{tu('loading')}</div>
      ) : sections.length === 0 ? (
        <div className="text-text-muted text-body">{tu('fw.liveEmpty')}</div>
      ) : (
        sections.map((s) => (
          <details key={s.title} className="rounded-sm border border-hover/10 bg-hover/2" open>
            <summary className="cursor-pointer px-3 py-2 text-body font-mono text-emerald-300 select-none">
              {s.title} <span className="text-text-muted text-body">({s.body.split('\n').length} lines)</span>
            </summary>
            <pre className="px-3 pb-3 pt-1 overflow-x-auto text-body leading-relaxed text-text-primary/80 font-mono whitespace-pre">
{s.body}
            </pre>
          </details>
        ))
      )}
    </div>
  )
}

// ---------------- Scripts ----------------

function ScriptsPanel({ onError }: { onError: (e: string | null) => void }) {
  const tu = useTranslations('ui')
  const [files, setFiles] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)

  const load = async () => {
    setRefreshing(true)
    try {
      const r = await fetch('/api/firewall/scripts')
      if (r.status === 403) throw new Error('Admin only')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = await r.json()
      setFiles(j.files || {})
      onError(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { queueMicrotask(() => { void load() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const paths = Object.keys(files).sort()

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-body text-text-muted">
        <FileText size={16} className="text-sky-400" />
        <InfoHint text={tu('fw.scriptsNote')} />
        <button
          onClick={load}
          disabled={refreshing}
          className="ml-auto inline-flex items-center gap-1.5 px-2 py-1 rounded-sm bg-hover/5 hover:bg-hover/10 text-body disabled:opacity-50"
        >
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          {tu('refresh')}
        </button>
      </div>

      {loading ? (
        <div className="text-text-muted text-body">{tu('loading')}</div>
      ) : paths.length === 0 ? (
        <div className="text-text-muted text-body">{tu('empty')}</div>
      ) : (
        paths.map((p) => (
          <details key={p} className="rounded-sm border border-hover/10 bg-hover/2">
            <summary className="cursor-pointer px-3 py-2 text-body font-mono text-sky-300 select-none flex items-center gap-2">
              {p} <span className="text-text-muted text-body">({files[p].split('\n').length} lines)</span>
            </summary>
            <pre className="px-3 pb-3 pt-1 overflow-x-auto text-body leading-relaxed text-text-primary/80 font-mono whitespace-pre">
{files[p]}
            </pre>
          </details>
        ))
      )}
    </div>
  )
}

// ---------------- Banlist ----------------

const IP_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/

function BanlistPanel({ onError }: { onError: (e: string | null) => void }) {
  const tu = useTranslations('ui')
  const [ips, setIps] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [newIp, setNewIp] = useState('')
  const [busy, setBusy] = useState(false)

  const load = async () => {
    setRefreshing(true)
    try {
      const r = await fetch('/api/firewall/banlist')
      if (r.status === 403) throw new Error('Admin only')
      if (!r.ok) throw new Error(`HTTP ${r.status}`)
      const j = await r.json()
      setIps(j.ips || [])
      onError(null)
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => { queueMicrotask(() => { void load() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const add = async () => {
    if (!IP_RE.test(newIp)) {
      onError(tu('fw.ipInvalid'))
      return
    }
    setBusy(true)
    try {
      const r = await fetch('/api/firewall/banlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'add', ip: newIp }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
      setNewIp('')
      onError(null)
      await load()
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const remove = async (ip: string) => {
    if (!confirm(tu('fw.confirmUnban', { ip }))) return
    setBusy(true)
    try {
      const r = await fetch('/api/firewall/banlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'remove', ip }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
      onError(null)
      await load()
    } catch (e: unknown) {
      onError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3 text-body text-text-muted">
        <ShieldAlert size={16} className="text-rose-400" />
        <InfoHint text={tu('fw.banNote')} />
        <button
          onClick={load}
          disabled={refreshing}
          className="ml-auto inline-flex items-center gap-1.5 px-2 py-1 rounded-sm bg-hover/5 hover:bg-hover/10 text-body disabled:opacity-50"
        >
          <RefreshCw size={12} className={refreshing ? 'animate-spin' : ''} />
          {tu('refresh')}
        </button>
      </div>

      <div className="rounded-sm border border-hover/10 bg-hover/2 p-3 flex flex-wrap gap-2 items-center">
        <input
          value={newIp}
          onChange={(e) => setNewIp(e.target.value.trim())}
          placeholder={tu('fw.ipPh')}
          className="flex-1 min-w-0 sm:min-w-[200px] px-2 py-1 rounded-sm bg-background/60 border border-hover/10 text-body font-mono focus:outline-hidden focus:border-emerald-500/50"
          onKeyDown={(e) => { if (e.key === 'Enter') add() }}
        />
        <button
          onClick={add}
          disabled={busy || !newIp}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-sm bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 text-body hover:bg-emerald-500/30 disabled:opacity-40"
        >
          <Plus size={14} />
          {tu('fw.ban')}
        </button>
      </div>

      {loading ? (
        <div className="text-text-muted text-body">{tu('loading')}</div>
      ) : ips.length === 0 ? (
        <div className="text-text-muted text-body">{tu('fw.banEmpty')}</div>
      ) : (
        <div className="rounded-sm border border-hover/10 overflow-hidden">
          <div className="px-3 py-2 text-body text-text-muted bg-hover/2 flex justify-between">
            <span>{ips.length} entries</span>
          </div>
          <ul className="divide-y divide-white/5">
            {ips.map((ip) => (
              <li key={ip} className="px-3 py-2 flex items-center gap-3 text-body font-mono hover:bg-hover/2">
                <span className="flex-1">{ip}</span>
                <button aria-label={tu('remove')}
                  onClick={() => remove(ip)}
                  disabled={busy}
                  className="p-1 rounded-sm text-rose-400 hover:bg-rose-500/10 disabled:opacity-40"
                  title={tu('remove')}
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
