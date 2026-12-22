'use client'

// One port of a switch, to be changed: on or off, its name, the network it is in, power over Ethernet. What is asked for
// is carried out by the collector that reads the switch, seconds later, and its answer is shown here (lib/sourceTasks.ts).

import Link from 'next/link'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { AlertTriangle, Check, Loader2, SlidersHorizontal } from 'lucide-react'
import type { SwitchPage, SwitchPortRow } from '@/lib/switchPage'
import type { PortAsk, TaskView } from '@/lib/sourceTasks'

const INPUT = 'w-full rounded-md border border-border bg-background px-2.5 py-1.5 text-sm text-text-primary disabled:opacity-60'
const STATES = ['waiting', 'late', 'done', 'refused', 'not-allowed', 'own-port', 'unsupported', 'error'] as const
/** how long an answer stays under the form */
const SHOWN_MS = 10 * 60_000

export default function PortPanel({ d, port, onAsked }: { d: SwitchPage; port: SwitchPortRow; onAsked: () => Promise<void> }) {
  const t = useTranslations('switchPage.change')
  // only what was touched; the rest is what the switch says, and follows it
  const [draft, setDraft] = useState<PortAsk>({})
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  if (d.change === 'look') return null

  const now: Required<PortAsk> = { admin: !port.off, alias: port.alias, vlan: port.vlan ?? 1, poe: port.poe !== undefined && port.poe !== 'off' }
  const v = { ...now, ...draft }
  const changed = (Object.keys(draft) as (keyof PortAsk)[]).filter((k) => draft[k] !== now[k])
  const task = d.tasks.find((x) => x.port === port.index)
  const waiting = task?.state === 'waiting'

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    const cut = (changed.includes('admin') && !v.admin) || changed.includes('vlan') || (changed.includes('poe') && !v.poe)
    const who = port.behind.length ? port.behind.join(', ') : t('nobody')
    if (cut && !confirm(t('confirm', { port: port.name, who }))) return
    setBusy(true); setFailed(false)
    const r = await fetch(`/api/switches/${d.id}/ports`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ index: port.index, ...Object.fromEntries(changed.map((k) => [k, draft[k]])) }),
    }).catch(() => null)
    if (r?.ok) { setDraft({}); await onAsked() } else setFailed(true)
    setBusy(false)
  }

  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-text-primary"><SlidersHorizontal size={16} className="text-accent" />{t('title', { port: port.name })}</h2>
      {d.change === 'read' ? (
        <p className="text-xs text-text-muted">{t('readOnly')} <Link href={`/sites/${d.siteId}#sources`} className="text-accent hover:underline">{t('toSources')}</Link></p>
      ) : d.change === 'old' ? (
        <p className="text-xs text-text-muted">{t('old', { name: d.collector })} <Link href="/settings?tab=agents" className="text-accent hover:underline">{t('toAgents')}</Link></p>
      ) : (
        <form onSubmit={(e) => void save(e)} className="space-y-3">
          <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto]">
            <label className="block min-w-0 space-y-1"><span className="text-xs text-text-muted">{t('name')}</span>
              <input value={v.alias} maxLength={64} onChange={(e) => setDraft({ ...draft, alias: e.target.value })} className={INPUT} /></label>
            <label className="block min-w-0 space-y-1"><span className="text-xs text-text-muted">{t('vlan')}</span>
              {d.vlans.length ? (
                <select value={v.vlan} disabled={port.own} onChange={(e) => setDraft({ ...draft, vlan: Number(e.target.value) })} className={INPUT}>
                  {!d.vlans.some((x) => x.id === v.vlan) && <option value={v.vlan}>{v.vlan}</option>}
                  {d.vlans.map((x) => <option key={x.id} value={x.id}>{x.id}{x.name ? ` · ${x.name}` : ''}</option>)}
                </select>
              ) : <input value={t('noVlans')} disabled readOnly className={INPUT} />}
            </label>
            <Switch label={t('on')} on={v.admin} disabled={port.own} onChange={(admin) => setDraft({ ...draft, admin })} />
            {port.poe !== undefined && <Switch label="PoE" on={v.poe} disabled={port.own} onChange={(poe) => setDraft({ ...draft, poe })} />}
          </div>
          {port.tagged && port.tagged.length > 0 && <p className="text-xs text-text-muted">{t('tagged', { list: port.tagged.join(', ') })}</p>}
          {port.own && <p className="flex items-start gap-1.5 text-xs text-warn"><AlertTriangle size={13} className="mt-px shrink-0" />{t('own')}</p>}
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" disabled={busy || !changed.length} className="rounded-md border border-accent/40 px-3 py-1.5 text-sm text-accent transition-colors hover:bg-accent/10 disabled:opacity-50">{t('apply')}</button>
            {changed.length > 0 && <button type="button" onClick={() => setDraft({})} className="text-xs text-text-muted hover:text-text-primary">{t('undo')}</button>}
            {failed ? <span role="alert" className="text-xs text-bad">{t('failed')}</span> : task && <Answer task={task} busy={waiting} />}
          </div>
          <p className="text-xs text-text-muted">{t('saveHint')}</p>
        </form>
      )}
    </section>
  )
}

function Switch({ label, on, disabled, onChange }: { label: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex h-[2.125rem] cursor-pointer items-center gap-2 text-sm text-text-primary">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="h-4 w-4 accent-[rgb(var(--accent))]" />{label}
    </label>
  )
}

function Answer({ task, busy }: { task: TaskView; busy: boolean }) {
  const t = useTranslations('switchPage.change')
  // an old answer says nothing about the port now
  const [opened] = useState(() => Date.now())
  if (opened - Date.parse(task.at) > SHOWN_MS) return null
  const state = STATES.find((s) => s === task.state) ?? 'error'
  return (
    <span className={`flex min-w-0 items-center gap-1.5 text-xs ${state === 'done' ? 'text-accent' : state === 'waiting' ? 'text-text-muted' : 'text-warn'}`} title={task.detail || undefined}>
      {busy ? <Loader2 size={13} className="shrink-0 animate-spin" /> : state === 'done' ? <Check size={13} className="shrink-0" /> : <AlertTriangle size={13} className="shrink-0" />}
      {t(`state.${state}`)}
    </span>
  )
}
