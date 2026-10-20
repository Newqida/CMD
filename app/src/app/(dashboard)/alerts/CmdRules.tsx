'use client'

// CMD's own alert rules: list with the live state (normal.cmdAlerts) and an editor.
// The list is stored through /api/alerts/rules (the whole list is replaced on every save);
// "Check" runs the query once through /api/alerts/rules/test.

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import FieldLabel from '@/components/FieldLabel'
import { Plus, Pencil, Trash2, Play, X, Loader2, CircleDot, Sparkles } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import { useAggEntry } from '@/lib/useAggEntry'
import type { AlertRule, CmdAlertsSnapshot, Op, RuleStatus, Severity } from '@/lib/alertRules'
import { TOPICS, topicOf, type Topic } from '@/lib/alertTopics'
import Modal from '@/components/Modal'

const OPS: Op[] = ['>', '>=', '<', '<=', '==', '!=']
const FOR_PRESETS = [0, 60, 300, 600, 1800, 3600]

// Ready-made rules: plain node_exporter / Prometheus metrics that exist on any site.
// The name comes from i18n (alerts.cmd.tpl.<key>).
const TEMPLATES: (Omit<AlertRule, 'id' | 'enabled' | 'name'> & { key: string })[] = [
  { key: 'targetDown', query: 'up', op: '==', threshold: 0, forSec: 120, severity: 'critical' },
  { key: 'cpu', query: '100 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100', op: '>', threshold: 90, forSec: 600, severity: 'warning' },
  { key: 'ram', query: '(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) * 100', op: '>', threshold: 90, forSec: 600, severity: 'warning' },
  { key: 'disk', query: '(1 - node_filesystem_avail_bytes{fstype!~"tmpfs|overlay|squashfs"} / node_filesystem_size_bytes{fstype!~"tmpfs|overlay|squashfs"}) * 100', op: '>', threshold: 85, forSec: 300, severity: 'warning' },
]

const EMPTY: AlertRule = { id: '', name: '', query: '', op: '>', threshold: 0, forSec: 300, severity: 'warning', enabled: true }

const STATE_COLOR: Record<RuleStatus['state'], string> = {
  firing: 'text-red-400', pending: 'text-amber-400', inactive: 'text-emerald-400', error: 'text-red-400', disabled: 'text-text-muted',
}

function formatFor(sec: number): string {
  if (sec === 0) return '0'
  if (sec % 3600 === 0) return `${sec / 3600}h`
  if (sec % 60 === 0) return `${sec / 60}m`
  return `${sec}s`
}

const labelText = (l: Record<string, string>) => l.instance ?? l.job ?? Object.entries(l).map(([k, v]) => `${k}=${v}`).join(', ')

export default function CmdRules({ canEdit }: { canEdit: boolean }) {
  const t = useTranslations('alerts.cmd')
  const live = useAggEntry<CmdAlertsSnapshot>('normal.cmdAlerts').data
  const [rules, setRules] = useState<AlertRule[] | null>(null)
  const [edit, setEdit] = useState<{ index: number; rule: AlertRule } | null>(null)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/alerts/rules', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(j => setRules(j.rules))
      .catch(e => setErr(e instanceof Error ? e.message : String(e)))
  }, [])

  const save = async (next: AlertRule[]): Promise<string | null> => {
    const r = await fetch('/api/alerts/rules', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rules: next }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return j.error ?? `HTTP ${r.status}`
    setRules(j.rules)
    return null
  }
  const status = (id: string) => live?.rules.find(s => s.id === id)

  return (
    <section className="bg-surface rounded-lg border border-border">
      <header className="px-4 py-2 border-b border-border flex items-center gap-2">
        <h2 className="text-text-primary text-sm font-medium">{t('title')}</h2>
        <InfoHint text={t('hint')} />
        <span className="text-xs text-text-muted ml-auto">{rules ? t('count', { n: rules.length }) : ''}</span>
        {canEdit && (
          <button type="button" onClick={() => setEdit({ index: -1, rule: { ...EMPTY } })}
            className="px-2 py-1 text-body rounded-sm border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 flex items-center gap-1">
            <Plus size={12} /> {t('add')}
          </button>
        )}
      </header>
      {err && <div className="px-4 py-3 text-body text-red-400">{err}</div>}
      {rules?.length === 0 && <div className="px-4 py-5 text-center text-xs text-text-muted">{t(canEdit ? 'emptyEdit' : 'empty')}</div>}
      {rules && TOPICS.map((topic) => {
        const group = rules.map((r, i) => ({ r, i })).filter(({ r }) => topicOf(r) === topic)
        if (!group.length) return null
        const firing = group.filter(({ r }) => status(r.id)?.state === 'firing').length
        return (
          <div key={topic}>
            <h3 className="px-4 pt-3 pb-1 text-xs uppercase tracking-wide text-text-muted flex items-center gap-2">
              {t(`topic.${topic}`)} <span className="normal-case tracking-normal">· {group.length}</span>
              {firing > 0 && <span className="normal-case tracking-normal text-red-400">· {t('firingN', { n: firing })}</span>}
            </h3>
      <ul className="divide-y divide-border">
        {group.map(({ r, i }) => {
          const s = status(r.id)
          const state = r.enabled ? s?.state ?? 'inactive' : 'disabled'
          return (
            <li key={r.id} className="px-4 py-2.5 group">
              <div className="flex items-center gap-2 text-body">
                <CircleDot size={12} className={`${STATE_COLOR[state]} shrink-0 ${state === 'firing' ? 'motion-safe:animate-pulse' : ''}`} />
                <span className={`text-body ${r.enabled ? 'text-text-primary' : 'text-text-muted line-through'}`}>{r.name}</span>
                <span className={r.severity === 'critical' ? 'text-red-400' : 'text-amber-400'}>{r.severity}</span>
                <span className="text-text-muted text-xs">· {t(`state.${state}`)}</span>
                <code className="hidden md:block text-text-muted truncate min-w-0 flex-1 text-xs">{r.query} {r.op} {r.threshold}{r.forSec ? ` · ${t('forShort', { v: formatFor(r.forSec) })}` : ''}</code>
                {canEdit && (
                  <span className="ml-auto flex items-center gap-1 opacity-60 group-hover:opacity-100">
                    <button aria-label={t('edit')} type="button" title={t('edit')} onClick={() => setEdit({ index: i, rule: { ...r } })} className="p-1 text-text-muted hover:text-text-primary"><Pencil size={12} /></button>
                    <button aria-label={t('delete')} type="button" title={t('delete')} onClick={() => { if (confirm(t('confirmDelete', { name: r.name }))) void save(rules.filter((_, j) => j !== i)) }} className="p-1 text-text-muted hover:text-red-400"><Trash2 size={12} /></button>
                  </span>
                )}
              </div>
              {s?.error && <div className="text-body text-red-400 mt-1 pl-5 font-mono truncate" title={s.error}>{s.error}</div>}
              {s && s.matches.length > 0 && (
                <ul className="mt-1 pl-5 space-y-0.5">
                  {s.matches.slice(0, 8).map((m, k) => (
                    <li key={k} className="text-body flex items-center gap-2">
                      <span className={m.state === 'firing' ? 'text-red-400' : 'text-amber-400'}>●</span>
                      <span className="font-mono text-text-primary truncate">{labelText(m.labels) || '—'}</span>
                      <span className="font-mono text-text-muted text-xs">{Number(m.value.toFixed(2))}</span>
                    </li>
                  ))}
                  {s.matches.length > 8 && <li className="text-xs text-text-muted">+{s.matches.length - 8}</li>}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
          </div>
        )
      })}
      {edit && rules && (
        <RuleModal
          initial={edit.rule}
          onClose={() => setEdit(null)}
          onSave={async (rule) => {
            const next = edit.index < 0 ? [...rules, rule] : rules.map((x, j) => (j === edit.index ? rule : x))
            const e = await save(next)
            if (!e) setEdit(null)
            return e
          }}
        />
      )}
    </section>
  )
}

interface TestResult { count?: number; series?: { labels: Record<string, string>; value: number }[]; error?: string }

function RuleModal({ initial, onClose, onSave }: { initial: AlertRule; onClose: () => void; onSave: (r: AlertRule) => Promise<string | null> }) {
  const tc = useTranslations('ui')
  const t = useTranslations('alerts.cmd')
  const [r, setR] = useState<AlertRule>(initial)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [test, setTest] = useState<TestResult | null>(null)
  const [testing, setTesting] = useState(false)
  const set = <K extends keyof AlertRule>(k: K, v: AlertRule[K]) => setR(x => ({ ...x, [k]: v }))
  const isNew = !initial.id

  const runTest = async () => {
    setTesting(true); setTest(null)
    try {
      const res = await fetch('/api/alerts/rules/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: r.query }) })
      setTest(await res.json())
    } catch (e) { setTest({ error: e instanceof Error ? e.message : String(e) }) } finally { setTesting(false) }
  }
  const submit = async () => {
    setBusy(true); setErr(null)
    const e = await onSave(r)
    if (e) { setErr(e); setBusy(false) }
  }
  const input = 'w-full bg-background border border-border rounded-sm px-2 py-1.5 text-body text-text-primary placeholder:text-text-muted placeholder:opacity-60'

  return (
    <Modal onClose={onClose} label={isNew ? t('newTitle') : t('editTitle')} className="bg-surface border border-border rounded-lg max-w-xl w-full max-h-[90vh] overflow-y-auto">
        <header className="px-4 py-3 border-b border-border flex items-center justify-between">
          <h2 className="text-text-primary text-sm font-medium">{isNew ? t('newTitle') : t('editTitle')}</h2>
          <button aria-label={tc('close')} type="button" onClick={onClose} className="text-text-muted hover:text-text-primary"><X size={16} /></button>
        </header>
        <div className="p-4 space-y-3">
          {isNew && (
            <div className="flex flex-wrap items-center gap-1.5 text-body">
              <span className="text-text-muted flex items-center gap-1 text-xs"><Sparkles size={12} />{t('templates')}</span>
              {TEMPLATES.map(({ key, ...tp }) => (
                <button key={key} type="button" onClick={() => { setR({ ...EMPTY, ...tp, name: t(`tpl.${key}`) }); setTest(null) }}
                  className="px-2 py-0.5 rounded-sm border border-border text-text-muted hover:text-text-primary text-xs">{t(`tpl.${key}`)}</button>
              ))}
            </div>
          )}
          <label className="block">
            <FieldLabel label={t('name')} hint={t('h.name')} required />
            <input className={input} value={r.name} maxLength={80} placeholder={t('ph.name')} onChange={e => set('name', e.target.value)} />
          </label>
          <label className="block">
            <FieldLabel label={t('topicLabel')} />
            <select className={input} value={r.topic ?? ''} onChange={e => set('topic', (e.target.value || undefined) as Topic | undefined)}>
              <option value="">{t('topicAuto', { topic: t(`topic.${topicOf({ query: r.query })}`) })}</option>
              {TOPICS.map(tp => <option key={tp} value={tp}>{t(`topic.${tp}`)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="flex items-center gap-1"><FieldLabel label={t('query')} hint={t('h.query')} required /><InfoHint text={t('queryHint')} /></span>
            <textarea className={`${input} font-mono text-body h-20`} placeholder={t('ph.query')} value={r.query} maxLength={500} onChange={e => { set('query', e.target.value); setTest(null) }} />
          </label>
          <div className="flex items-center gap-2">
            <button type="button" onClick={runTest} disabled={!r.query.trim() || testing}
              className="px-2 py-1 text-xs rounded-sm border border-border text-text-muted hover:text-text-primary disabled:opacity-50 flex items-center gap-1">
              {testing ? <Loader2 size={12} className="animate-spin" /> : <Play size={12} />} {t('check')}
            </button>
            {test?.error && <span className="text-body text-red-400 font-mono truncate" title={test.error}>{test.error}</span>}
            {test && !test.error && <span className="text-xs text-text-muted">{t('series', { n: test.count ?? 0 })}</span>}
          </div>
          {test?.series && test.series.length > 0 && (
            <ul className="bg-background/50 rounded-sm border border-border p-2 space-y-0.5 max-h-32 overflow-y-auto">
              {test.series.map((s, i) => (
                <li key={i} className="text-body font-mono flex gap-2">
                  <span className="text-text-muted truncate flex-1 text-xs">{labelText(s.labels) || '—'}</span>
                  <span className="text-text-primary">{Number(s.value.toFixed(3))}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <label className="block">
              <FieldLabel label={t('condition')} hint={t('h.condition')} />
              <select className={input} value={r.op} onChange={e => set('op', e.target.value as Op)}>
                {OPS.map(o => <option key={o} value={o}>{o}</option>)}
              </select>
            </label>
            <label className="block">
              <FieldLabel label={t('threshold')} hint={t('h.threshold')} />
              <input className={input} type="number" step="any" value={r.threshold} onChange={e => set('threshold', Number(e.target.value))} />
            </label>
            <label className="block">
              <span className="flex items-center gap-1"><FieldLabel label={t('for')} hint={t('h.for')} /><InfoHint text={t('forHint')} /></span>
              <select className={input} value={r.forSec} onChange={e => set('forSec', Number(e.target.value))}>
                {Array.from(new Set([...FOR_PRESETS, r.forSec])).sort((a, b) => a - b).map(s => <option key={s} value={s}>{s === 0 ? t('immediately') : formatFor(s)}</option>)}
              </select>
            </label>
            <label className="block">
              <FieldLabel label={t('severity')} hint={t('h.severity')} />
              <select className={input} value={r.severity} onChange={e => set('severity', e.target.value as Severity)}>
                <option value="warning">warning</option>
                <option value="critical">critical</option>
              </select>
            </label>
          </div>
          <label className="block">
            <FieldLabel label={t('summary')} hint={t('h.summary')} />
            <input className={input} value={r.summary ?? ''} maxLength={200} placeholder={t('ph.summary')} onChange={e => set('summary', e.target.value)} />
          </label>
          <fieldset className="flex flex-wrap items-center gap-4">
            <legend className="mb-1"><FieldLabel label={t('notifyTo')} hint={t('h.notify')} /></legend>
            {(['telegram', 'discord'] as const).map(c => (
              <label key={c} className="flex items-center gap-2 text-body text-text-primary">
                <input type="checkbox" checked={(r.notify ?? []).includes(c)}
                  onChange={e => set('notify', e.target.checked ? [...(r.notify ?? []), c] : (r.notify ?? []).filter(x => x !== c))} />
                {c === 'telegram' ? 'Telegram' : 'Discord'}
              </label>
            ))}
          </fieldset>
          <label className="flex items-center gap-2 text-body text-text-primary">
            <input type="checkbox" checked={r.enabled} onChange={e => set('enabled', e.target.checked)} />
            {t('enabled')}
          </label>
          {err && <div className="text-body text-red-400">{err}</div>}
        </div>
        <footer className="px-4 py-3 border-t border-border flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-3 py-1.5 text-body rounded-sm border border-border text-text-muted hover:text-text-primary disabled:opacity-50">{t('cancel')}</button>
          <button type="button" onClick={submit} disabled={busy || !r.name.trim() || !r.query.trim()}
            className="px-3 py-1.5 text-body rounded-sm border border-accent/40 bg-accent/20 text-accent hover:bg-accent/30 disabled:opacity-50">{busy ? t('saving') : t('save')}</button>
        </footer>
      </Modal>
  )
}
