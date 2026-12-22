'use client'

// One backup plan: what, from which host, where to, when, and how many copies to keep.
import { useState, type ReactNode } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import Modal from '@/components/Modal'
import type { BackupsPage, PlanRow } from '@/lib/backupPage'
import { formatBytes } from './bytes'
import { ask } from './OwnBackups'

const INPUT = 'w-full bg-background border border-border rounded-sm px-2 py-1.5 text-body text-text-primary focus:outline-none focus:border-accent'
const chip = (on: boolean) => `px-2 py-1 text-xs rounded-sm border transition-colors ${on ? 'border-accent/50 bg-accent/15 text-accent' : 'border-border text-text-muted hover:text-text-primary'}`
const MODES = ['snapshot', 'suspend', 'stop'] as const

export default function PlanForm({ plan, data, onClose, onSaved }: { plan: PlanRow | null; data: BackupsPage; onClose: () => void; onSaved: () => Promise<void> }) {
  const t = useTranslations('backup.own')
  const locale = useLocale()
  const hosts = data.hosts.filter((h) => h.mayControl)
  const [kind, setKind] = useState<'guests' | 'database'>(plan?.kind ?? (hosts.length ? 'guests' : 'database'))
  const [hostId, setHostId] = useState(plan?.kind === 'guests' ? plan.hostId : hosts[0]?.id ?? '')
  const [every, setEvery] = useState(!plan?.vmids.length)
  const [vmids, setVmids] = useState<number[]>(plan?.vmids ?? [])
  const host = hosts.find((h) => h.id === hostId)
  const [picked, setPicked] = useState(plan?.storage ?? '')
  const storage = host && !host.storages.some((s) => s.name === picked) && picked !== plan?.storage ? host.storages[0]?.name ?? '' : picked || host?.storages[0]?.name || ''
  const [mode, setMode] = useState(plan?.mode ?? 'snapshot')
  const [days, setDays] = useState<number[]>(plan?.days ?? [1, 2, 3, 4, 5, 6, 7])
  const [at, setAt] = useState(plan?.at ?? '02:30')
  const [keep, setKeep] = useState(String(plan?.keep ?? 3))
  const [enabled, setEnabled] = useState(plan?.enabled ?? true)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

  const n = Number(keep)
  const ready = days.length > 0 && /^\d\d:\d\d$/.test(at) && Number.isInteger(n) && n >= 1 && n <= 365
    && (kind === 'database' ? data.mayManage : !!host && !!storage && (every || vmids.length > 0))

  const save = async () => {
    setBusy(true)
    const body = { kind, enabled, days, at, tz, keep: n, ...(kind === 'guests' ? { hostId, vmids: every ? [] : vmids, storage, mode } : {}) }
    const ok = await ask(plan ? `/api/backups/plans/${plan.id}` : '/api/backups/plans', plan ? 'PUT' : 'POST', body)
    setFailed(!ok)
    if (ok) await onSaved()
    setBusy(false)
  }
  const flip = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v].sort((a, b) => a - b))

  return (
    <Modal label={plan ? t('edit') : t('add')} onClose={busy ? undefined : onClose} className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-surface border border-border rounded-xl p-5">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) void save() }}>
        <h2 className="text-text-primary text-sm font-medium">{plan ? t('edit') : t('add')}</h2>
        <div className="flex gap-1.5">
          {hosts.length > 0 && <button type="button" aria-pressed={kind === 'guests'} onClick={() => setKind('guests')} className={chip(kind === 'guests')}>{t('guests')}</button>}
          {data.mayManage && <button type="button" aria-pressed={kind === 'database'} onClick={() => setKind('database')} className={chip(kind === 'database')}>{t('database')}</button>}
        </div>

        {kind === 'guests' && (
          <>
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label={t('host')}>
                <select value={hostId} onChange={(e) => { setHostId(e.target.value); setVmids([]) }} className={INPUT}>
                  {hosts.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                </select>
              </Field>
              <Field label={t('storage')}>
                <select value={storage} onChange={(e) => setPicked(e.target.value)} className={INPUT}>
                  {host?.storages.map((s) => <option key={s.name} value={s.name}>{s.name}{s.free !== null ? ` · ${t('free', { size: formatBytes(s.free) })}` : ''}</option>)}
                </select>
              </Field>
            </div>
            {host && host.storages.length === 0 && <p className="text-xs text-warn">{t('noStorage')}</p>}
            {host?.collector && <p className="text-xs text-text-muted">{t('byCollector', { name: host.collector })} <code className="font-mono text-text-primary">cmd-agent backups on</code></p>}
            <Field label={t('what')}>
              <div className="flex gap-1.5 mb-2">
                <button type="button" aria-pressed={every} onClick={() => setEvery(true)} className={chip(every)}>{t('all')}</button>
                <button type="button" aria-pressed={!every} onClick={() => setEvery(false)} className={chip(!every)}>{t('choose')}</button>
              </div>
              {!every && (
                <div className="flex flex-wrap gap-1.5 max-h-40 overflow-y-auto">
                  {host?.guests.map((g) => (
                    <button key={g.vmid} type="button" aria-pressed={vmids.includes(g.vmid)} onClick={() => setVmids((v) => flip(v, g.vmid))} className={chip(vmids.includes(g.vmid))}>
                      <span className="font-mono opacity-70">{g.vmid}</span> {g.name}
                    </button>
                  ))}
                </div>
              )}
            </Field>
          </>
        )}

        <Field label={t('days')}>
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 7].map((d) => (
              <button key={d} type="button" aria-pressed={days.includes(d)} onClick={() => setDays((v) => flip(v, d))} className={`${chip(days.includes(d))} capitalize`}>
                {new Date(Date.UTC(2024, 0, d, 12)).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })}
              </button>
            ))}
          </div>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('time')} hint={tz}><input type="time" required value={at} onChange={(e) => setAt(e.target.value)} className={INPUT} /></Field>
          <Field label={t('keep')} hint={t('keepHint')}><input type="number" required min={1} max={365} value={keep} onChange={(e) => setKeep(e.target.value)} className={INPUT} /></Field>
        </div>
        {kind === 'guests' && (
          <Field label={t('mode')} hint={t(`modeHint.${mode}`)}>
            <select value={mode} onChange={(e) => setMode(e.target.value)} className={INPUT}>{MODES.map((m) => <option key={m} value={m}>{t(`modes.${m}`)}</option>)}</select>
          </Field>
        )}
        <label className="flex items-center gap-2 text-body text-text-primary"><input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />{t('enabled')}</label>
        {failed && <p role="alert" className="text-xs text-bad">{t('failedAsk')}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="px-3 py-1.5 text-body rounded-sm border border-border text-text-muted hover:text-text-primary">{t('cancel')}</button>
          <button type="submit" disabled={!ready || busy} className="px-3 py-1.5 text-body rounded-sm border border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 disabled:opacity-50">{t('save')}</button>
        </div>
      </form>
    </Modal>
  )
}

// a div and not a label: half of these hold several buttons
const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <div className="space-y-1 min-w-0" role="group" aria-label={label}>
    <span className="block text-xs text-text-muted">{label}</span>
    {children}
    {hint && <span className="block text-xs text-text-muted">{hint}</span>}
  </div>
)
