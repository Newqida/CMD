'use client'

// Events → Metrics: what Prometheus collects (scrape targets by job) and the site's own metrics
// (customTiles: PromQL → number, also shown as tiles on the Dashboard). Own metrics are edited here
// by an admin and saved into the site description (PUT /api/site/config, section customTiles).

import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import { Activity, ChevronDown, CheckCircle2, XCircle, Pencil, Save, X } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import { useAggEntry } from '@/lib/useAggEntry'
import { CustomTilesForm } from '@/components/site/editor/forms'
import type { CustomTileValue } from '@/lib/collect/collectors/normal'

interface Target {
  instance: string
  job: string
  up: 0 | 1
  expected?: boolean
  scrapeUrl?: string
  lastScrape?: string
  durationSec?: number
  lastError?: string
}
interface TargetsResp { total: number; up: number; targets: Target[] }

const fmt = (v: number, decimals: number | null) => v.toLocaleString(undefined, { maximumFractionDigits: decimals ?? (Math.abs(v) >= 100 ? 0 : 2), minimumFractionDigits: decimals ?? 0 })

function ago(iso?: string): string {
  if (!iso || iso.startsWith('0001')) return '—'
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`
}

export default function MetricsView({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('metricsPage')
  const targets = useAggEntry<TargetsResp>('normal.targets')
  const tiles = useAggEntry<CustomTileValue[]>('normal.customTiles').data
  const [open, setOpen] = useState<string | null>(null)

  // jobs: problems first, then by name
  const jobs = useMemo(() => {
    const by = new Map<string, Target[]>()
    for (const x of targets.data?.targets ?? []) by.set(x.job, [...(by.get(x.job) ?? []), x])
    return Array.from(by.entries())
      .map(([job, list]) => ({ job, list: list.sort((a, b) => a.up - b.up || a.instance.localeCompare(b.instance)), down: list.filter(x => !x.up && !x.expected).length }))
      .sort((a, b) => b.down - a.down || a.job.localeCompare(b.job))
  }, [targets.data])

  return (
    <div className="space-y-6">
      <section className="bg-surface rounded-lg border border-border">
        <header className="px-4 py-2 border-b border-border flex items-center gap-2">
          <Activity size={14} className="ic-network" />
          <h2 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('targets')}</h2>
          <InfoHint text={t('targetsHint')} />
          {targets.data && (
            <span className="ml-auto text-xs text-text-muted">{t('targetsUp', { up: targets.data.up, total: targets.data.total })}</span>
          )}
        </header>
        {targets.error && <div className="px-4 py-3 text-body text-red-400">{targets.error}</div>}
        <div className="divide-y divide-border">
          {jobs.map(({ job, list, down }) => {
            const isOpen = open === job || (open === null && down > 0)
            return (
              <div key={job}>
                <button type="button" onClick={() => setOpen(isOpen ? '' : job)} className="w-full px-4 py-2 flex items-center gap-3 hover:bg-hover/5 transition-colors">
                  <ChevronDown size={14} className={`text-text-muted transition-transform ${isOpen ? '' : '-rotate-90'} text-xs`} />
                  <span className="text-body text-text-primary font-mono">{job}</span>
                  <span className="text-xs text-text-muted">{list.length}</span>
                  <span className="flex-1" />
                  {down > 0
                    ? <span className="text-body text-red-400 flex items-center gap-1"><XCircle size={12} />{t('downN', { n: down })}</span>
                    : <CheckCircle2 size={13} className="text-accent" />}
                </button>
                {isOpen && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="text-text-muted text-xs">
                        <tr className="border-t border-border/60">
                          <th className="text-left font-normal px-4 py-1.5 pl-11">{t('instance')}</th>
                          <th className="text-center font-normal px-2 py-1.5">{t('state')}</th>
                          <th className="text-center font-normal px-2 py-1.5">{t('lastScrape')}</th>
                          <th className="text-center font-normal px-2 py-1.5">{t('duration')}</th>
                          <th className="text-left font-normal px-4 py-1.5">{t('error')}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {list.map(x => (
                          <tr key={x.instance} className={`border-t border-border/40 ${x.expected && !x.up ? 'opacity-60' : ''}`}>
                            <td className="px-4 py-1.5 pl-11 font-mono text-text-primary" title={x.scrapeUrl}>{x.instance}</td>
                            <td className="px-2 py-1.5 text-center">
                              {x.up ? <span className="text-accent">up</span> : x.expected ? <span className="text-text-muted text-xs">{t('stopped')}</span> : <span className="text-red-400">down</span>}
                            </td>
                            <td className="px-2 py-1.5 text-center font-mono text-text-muted text-xs">{ago(x.lastScrape)}</td>
                            <td className="px-2 py-1.5 text-center font-mono text-text-muted text-xs">{x.durationSec ? `${(x.durationSec * 1000).toFixed(0)} ms` : '—'}</td>
                            <td className="px-4 py-1.5 text-red-400 truncate max-w-[24rem]" title={x.lastError}>{x.lastError || ''}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>

      <OwnMetrics isAdmin={isAdmin} values={Array.isArray(tiles) ? tiles : []} />
    </div>
  )
}

type Tile = { title: string; query: string; unit?: string; warn?: number | ''; bad?: number | ''; decimals?: number | '' }

function OwnMetrics({ isAdmin, values }: { isAdmin: boolean; values: CustomTileValue[] }) {
  const t = useTranslations('metricsPage')
  const router = useRouter()
  const [draft, setDraft] = useState<Tile[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const startEdit = async () => {
    setErr(null)
    const r = await fetch('/api/site/config', { cache: 'no-store' })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return setErr(j.error ?? `HTTP ${r.status}`)
    setDraft((j.sections?.customTiles ?? []) as Tile[])
  }
  const save = async () => {
    setBusy(true); setErr(null)
    try {
      const r = await fetch('/api/site/config', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ section: 'customTiles', value: draft }) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) return setErr(j.error ?? `HTTP ${r.status}`)
      setDraft(null); router.refresh()
    } finally { setBusy(false) }
  }

  return (
    <section className="bg-surface rounded-lg border border-border">
      <header className="px-4 py-2 border-b border-border flex items-center gap-2">
        <h2 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('own')}</h2>
        <InfoHint text={t('ownHint')} />
        <span className="ml-auto" />
        {isAdmin && draft === null && (
          <button type="button" onClick={startEdit} className="px-2 py-1 text-body rounded border border-border text-text-muted hover:text-text-primary flex items-center gap-1"><Pencil size={11} />{t('edit')}</button>
        )}
        {draft !== null && (
          <>
            <button type="button" onClick={() => setDraft(null)} disabled={busy} className="px-2 py-1 text-body rounded border border-border text-text-muted hover:text-text-primary flex items-center gap-1"><X size={11} />{t('cancel')}</button>
            <button type="button" onClick={save} disabled={busy} className="px-2 py-1 text-body rounded border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 flex items-center gap-1"><Save size={11} />{t('save')}</button>
          </>
        )}
      </header>
      {err && <div className="px-4 pt-3 text-body text-red-400">{err}</div>}
      {draft !== null ? (
        <div className="p-4"><CustomTilesForm value={draft as never} onChange={v => setDraft(v as Tile[])} meta={{ modules: [], templates: [], guests: [] }} /></div>
      ) : values.length === 0 ? (
        <div className="px-4 py-5 text-center text-xs text-text-muted">{t(isAdmin ? 'ownEmptyEdit' : 'ownEmpty')}</div>
      ) : (
        <ul className="divide-y divide-border">
          {values.map((v, i) => {
            const tone = v.value === null ? 'text-text-muted' : v.bad !== null && v.value >= v.bad ? 'text-red-400' : v.warn !== null && v.value >= v.warn ? 'text-yellow-400' : 'text-text-primary'
            return (
              <li key={`${v.title}${i}`} className="px-4 py-2 flex items-center gap-3 text-body">
                <span className="text-text-primary">{v.title}</span>
                {v.error && <span className="text-body text-red-400 truncate" title={v.error}>{v.error}</span>}
                <span className={`ml-auto font-mono ${tone}`}>{v.value === null ? '—' : `${fmt(v.value, v.decimals)}${v.unit ? ` ${v.unit}` : ''}`}</span>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
