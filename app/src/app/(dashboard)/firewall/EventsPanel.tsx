'use client'

// Firewall feed: packets the gateway dropped and logged, newest first (/api/firewall/events, Loki job="gw_firewall").
// Filter by kind and period; a source address links to the ban list action of the Firewall tab.
import { useEffect, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { RefreshCw, Radar } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { FwEvent } from '@/app/api/firewall/events/route'

const KINDS = ['all', 'in', 'fwd', 'ban', 'scan'] as const
type Kind = typeof KINDS[number]
const TONE: Record<string, string> = { in: 'text-amber-400', fwd: 'text-sky-400', ban: 'text-red-400', scan: 'text-rose-400' }

export default function EventsPanel({ onError }: { onError: (e: string | null) => void }) {
  const tu = useTranslations('ui')
  const t = useTranslations('fwEvents')
  const locale = useLocale()
  const [days, setDays] = useState(7)
  const [kind, setKind] = useState<Kind>('all')
  const [events, setEvents] = useState<FwEvent[] | null>(null)
  const [busy, setBusy] = useState(false)

  const load = async (d = days) => {
    setBusy(true)
    try {
      const r = await fetch(`/api/firewall/events?days=${d}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`)
      setEvents(j.events); onError(null)
    } catch (e) { onError(e instanceof Error ? e.message : String(e)) } finally { setBusy(false) }
  }
  useEffect(() => { queueMicrotask(() => { void load() }) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = (events ?? []).filter(e => kind === 'all' || e.event === kind)
  const sources = new Set(shown.map(e => e.src)).size

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Radar size={16} className="ic-security" />
        <InfoHint text={t('hint')} />
        <div role="radiogroup" aria-label={t('kind')} className="inline-flex rounded-lg border border-border/60 p-0.5 text-xs">
          {KINDS.map(k => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)}
              className={`px-2.5 py-1 rounded-md ${kind === k ? 'bg-page-accent-15 text-page-accent' : 'text-text-muted hover:text-text-primary'}`}>{t(`k.${k}`)}</button>
          ))}
        </div>
        <select value={days} onChange={e => { const d = Number(e.target.value); setDays(d); void load(d) }} aria-label={t('period')}
          className="bg-background border border-border rounded-sm px-2 py-1 text-xs text-text-primary">
          {[1, 7, 30].map(d => <option key={d} value={d}>{t('days', { n: d })}</option>)}
        </select>
        <span className="text-xs text-text-muted">{t('summary', { n: shown.length, src: sources })}</span>
        <button type="button" onClick={() => void load()} disabled={busy}
          className="ml-auto inline-flex items-center gap-1.5 px-2 py-1 rounded-sm bg-hover/5 hover:bg-hover/10 text-body disabled:opacity-50">
          <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> {tu('refresh')}
        </button>
      </div>

      {events === null ? <p className="text-xs text-text-muted">{tu('loading')}</p>
        : shown.length === 0 ? <p className="py-6 text-center text-xs text-text-muted bg-surface border border-border rounded-xl">{t('empty')}</p>
        : (
          <div className="bg-surface border border-border rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left text-text-muted border-b border-border/60">
                {(['when', 'kind', 'from', 'to', 'port', 'iface'] as const).map(c => <th key={c} className="px-3 py-2 font-medium">{t(`col.${c}`)}</th>)}
              </tr></thead>
              <tbody>
                {shown.map((e, i) => (
                  <tr key={`${e.ts}-${i}`} className="border-b border-border/30">
                    <td className="px-3 py-1.5 font-mono text-text-muted whitespace-nowrap">{new Date(e.ts).toLocaleString(locale)}</td>
                    <td className={`px-3 py-1.5 whitespace-nowrap ${TONE[e.event] ?? 'text-text-muted'}`}>{t(`k.${e.event in TONE ? e.event : 'in'}` as 'k.in')}</td>
                    <td className="px-3 py-1.5 font-mono text-text-primary">{e.src}</td>
                    <td className="px-3 py-1.5 font-mono text-text-muted">{e.dst}</td>
                    <td className="px-3 py-1.5 font-mono text-text-muted whitespace-nowrap">{e.proto}{e.dport ? ` :${e.dport}` : ''}</td>
                    <td className="px-3 py-1.5 font-mono text-text-muted whitespace-nowrap">{e.inIf}{e.outIf ? ` → ${e.outIf}` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </div>
  )
}
