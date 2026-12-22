'use client'

// CMD's own backups: the switch, the plans and what came of the last runs. Off until somebody turns it on; nothing on
// this card touches the backups made some other way.
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { AlertTriangle, Database, HardDriveDownload, Loader2, Pencil, Play, Plus, Server, Trash2 } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import type { BackupsPage, PlanRow, RunRow } from '@/lib/backupPage'
import PlanForm from './PlanForm'
import { formatBytes } from './bytes'

const PENDING = ['queued', 'running', 'not-allowed', 'old']
const TONE: Record<string, string> = { ok: 'text-accent', running: 'text-accent', queued: 'text-text-muted', cancelled: 'text-text-muted', 'not-allowed': 'text-warn', old: 'text-warn', missed: 'text-warn', failed: 'text-bad' }
// what the hub says in a word of its own; anything else is Proxmox's text and is shown as it came
const REASONS = ['host-silent', 'no-guest', 'no-rights', 'hub-off', 'nobody-took', 'not-allowed', 'old']

export async function ask(url: string, method: string, body?: unknown): Promise<boolean> {
  const r = await fetch(url, { method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) }).catch(() => null)
  return !!r?.ok
}

export default function OwnBackups({ data, reload }: { data: BackupsPage; reload: () => Promise<void> }) {
  const t = useTranslations('backup.own')
  const locale = useLocale()
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [form, setForm] = useState<PlanRow | 'new' | null>(null)
  const { on, plans, runs } = data
  const mayAdd = data.mayManage || data.hosts.some((h) => h.mayControl)

  const act = async (what: string, url: string, method: string, body?: unknown) => {
    setBusy(what)
    setFailed(!(await ask(url, method, body)))
    await reload()
    setBusy(null)
  }
  const weekday = (d: number) => new Date(Date.UTC(2024, 0, d, 12)).toLocaleDateString(locale, { weekday: 'short', timeZone: 'UTC' })
  const when = (at: number) => new Date(at).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

  return (
    <section className="bg-surface border border-border rounded-xl divide-y divide-border/60">
      <header className="px-4 py-3 flex flex-wrap items-center gap-2">
        <HardDriveDownload size={16} className="ic-storage" />
        <h2 className="text-text-primary text-sm font-medium">{t('title')}</h2>
        <InfoHint text={t('hint')} guide="backups" />
        <span className={`text-xs ${on ? 'text-accent' : 'text-text-muted'}`}>{on ? t('on') : t('off')}</span>
        <span className="ml-auto flex items-center gap-3">
          {on && mayAdd && (
            <button type="button" onClick={() => setForm('new')} className="px-3 py-1.5 text-body rounded-sm border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 flex items-center gap-1.5"><Plus size={14} />{t('add')}</button>
          )}
          {data.mayManage && (
            <button type="button" role="switch" aria-checked={on} aria-label={t('title')} disabled={busy !== null} onClick={() => void act('switch', '/api/backups', 'POST', { on: !on })}
              className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${on ? 'bg-accent/30 border-accent/50' : 'bg-background border-border'}`}>
              <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${on ? 'left-[18px] bg-accent' : 'left-0.5 bg-text-muted'}`} />
            </button>
          )}
        </span>
      </header>

      {failed && <p role="alert" className="px-4 py-2 text-xs text-bad">{t('failedAsk')}</p>}
      {!on && <p className="px-4 py-3 text-body text-text-muted max-w-3xl">{t('offText')}</p>}
      {on && plans.length === 0 && <p className="px-4 py-6 text-center text-xs text-text-muted">{t('empty')}</p>}

      {on && plans.map((p) => {
        const mine = runs.filter((r) => r.planId === p.id)
        const waiting = mine.filter((r) => PENDING.includes(r.state))
        const last = mine.find((r) => !PENDING.includes(r.state))
        // the runs of the last time together: ten machines are not ten answers
        const batch = last ? mine.filter((r) => !PENDING.includes(r.state) && Math.abs(r.at - last.at) < 5_000) : []
        const bad = batch.filter((r) => r.state !== 'ok' && r.state !== 'cancelled')
        const name = p.kind === 'database' ? t('database') : p.vmids.length ? t('some', { n: p.vmids.length }) : t('all')
        return (
          <div key={p.id} className={`px-4 py-3 flex flex-wrap items-start gap-3 ${p.enabled ? '' : 'opacity-60'}`}>
            {p.kind === 'database' ? <Database size={16} className="text-accent mt-0.5 shrink-0" /> : <Server size={16} className="text-accent mt-0.5 shrink-0" />}
            <div className="min-w-0 flex-1 basis-64 space-y-1">
              <div className="flex flex-wrap items-baseline gap-x-2 text-sm text-text-primary">
                {name}
                <span className="text-xs text-text-muted">{p.kind === 'database' ? t('dumpFolder') : <>{p.hostName} → <span className="font-mono">{p.storage}</span></>}</span>
              </div>
              <div className="text-xs text-text-muted">
                {p.days.length === 7 ? t('daily') : p.days.map(weekday).join(', ')} · {p.at} · {t('keepN', { n: p.keep })}
                {p.enabled ? <> · {t('next', { at: when(p.next) })}</> : <> · {t('paused')}</>}
              </div>
              {waiting.length > 0 && <Progress runs={waiting} when={when} />}
              {batch.length > 0 && (
                <details className="text-xs">
                  <summary className={`cursor-pointer w-fit ${bad.length ? 'text-bad' : 'text-text-muted hover:text-text-primary'}`}>
                    {t('last', { at: when(last!.at), ok: batch.length - bad.length, n: batch.length })}
                  </summary>
                  <ul className="mt-1.5 space-y-1">{batch.map((r) => <Run key={r.id} r={r} />)}</ul>
                </details>
              )}
            </div>
            {p.mayEdit && (
              <div className="flex items-center gap-0.5 shrink-0">
                <button type="button" title={t('runNow')} aria-label={t('runNow')} disabled={busy !== null || waiting.length > 0} onClick={() => void act(p.id, `/api/backups/plans/${p.id}/run`, 'POST')}
                  className="p-1.5 text-text-muted hover:text-accent disabled:opacity-40">{busy === p.id || waiting.some((r) => r.state === 'running') ? <Loader2 size={15} className="animate-spin" /> : <Play size={15} />}</button>
                <button type="button" title={t('edit')} aria-label={t('edit')} onClick={() => setForm(p)} className="p-1.5 text-text-muted hover:text-accent"><Pencil size={15} /></button>
                <button type="button" title={t('delete')} aria-label={t('delete')} disabled={busy !== null} onClick={() => { if (confirm(t('deleteSure'))) void act('delete', `/api/backups/plans/${p.id}`, 'DELETE') }}
                  className="p-1.5 text-text-muted hover:text-bad disabled:opacity-40"><Trash2 size={15} /></button>
              </div>
            )}
          </div>
        )
      })}
      {form && <PlanForm plan={form === 'new' ? null : form} data={data} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await reload() }} />}
    </section>
  )

  function Progress({ runs: list, when: at }: { runs: RunRow[]; when: (n: number) => string }) {
    const stuck = list.find((r) => r.state === 'not-allowed' || r.state === 'old')
    const now = list.find((r) => r.state === 'running')
    if (stuck) return (
      <p className="text-xs text-warn flex items-start gap-1.5"><AlertTriangle size={12} className="mt-0.5 shrink-0" />
        <span>{t(`reason.${stuck.state}`, { name: stuck.collector })} <code className="font-mono text-text-primary">{stuck.state === 'old' ? '/usr/local/bin/cmd-agent-update' : 'cmd-agent backups on'}</code></span>
      </p>
    )
    return <p className="text-xs text-accent">{now ? t('running', { name: now.kind === 'database' ? t('database') : now.guest ?? String(now.vmid), left: list.length - 1 }) : t('queued', { n: list.length, at: at(list[list.length - 1].at) })}</p>
  }

  function Run({ r }: { r: RunRow }) {
    const reason = r.detail && REASONS.includes(r.detail) ? t(`reason.${r.detail}`, { name: r.collector }) : r.detail
    return (
      <li className="flex flex-wrap items-baseline gap-x-2 text-text-muted">
        <span className={TONE[r.state] ?? ''}>{t(`state.${r.state}`)}</span>
        <span className="text-text-primary">{r.kind === 'database' ? t('database') : r.guest ?? (r.vmid ? `VMID ${r.vmid}` : r.host)}</span>
        {r.size !== null && <span className="tabular-nums">{formatBytes(r.size)}</span>}
        {r.removed > 0 && <span>{t('removed', { n: r.removed })}</span>}
        {reason && <span className="basis-full pl-3 break-words">{reason}</span>}
      </li>
    )
  }
}
