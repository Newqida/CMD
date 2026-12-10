'use client'

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'

// Power at a site CMD cannot reach into: the board is here, the hand is the site's own collector.
//
// Deliberately slow to use. The machine is picked from a list the collector itself reported, the action is
// picked separately, and the phrase naming the site has to be typed — the mistake worth preventing is not
// "clicked the wrong button" but "right button, wrong site". Nothing happens on this page's own authority:
// the ask becomes a row the collector picks up within minutes, and the journal below says what came of it.

interface Target {
  target: string
  label: string
  vendor: string
  model: string
  collectorHost: string
}

interface Entry {
  id: string
  label: string
  target: string
  action: string
  status: string
  requestedBy: string
  requestedAt: string
  finishedAt: string | null
  how: string | null
  detail: string | null
}

const ACTIONS = ['off', 'restart', 'on'] as const
type Action = (typeof ACTIONS)[number]

const WORD: Record<Action, string> = { off: 'POWEROFF', restart: 'RESTART', on: 'POWERON' }
/** The same phrase the server insists on (lib/powerTasks.ts); typed verbatim, so never translated. */
const phraseFor = (action: Action, siteName: string) => `${WORD[action]} ${siteName}`

const STATUS_COLOR: Record<string, string> = {
  pending: 'text-text-muted',
  taken: 'text-accent',
  done: 'text-success',
  failed: 'text-danger',
  expired: 'text-warning',
}

export default function SitePower({ siteId, siteName }: { siteId: number; siteName: string }) {
  const t = useTranslations('power')
  const [targets, setTargets] = useState<Target[]>([])
  const [journal, setJournal] = useState<Entry[]>([])
  const [loading, setLoading] = useState(true)
  const [target, setTarget] = useState('')
  const [action, setAction] = useState<Action>('restart')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)

  async function refresh() {
    try {
      const r = await fetch(`/api/sites/${siteId}/power`, { cache: 'no-store' })
      if (!r.ok) return
      const j = (await r.json()) as { targets: Target[]; journal: Entry[] }
      setTargets(j.targets ?? [])
      setJournal(j.journal ?? [])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    queueMicrotask(() => { void refresh() })
    // while a row is open, the answer changes without anybody clicking: the collector has it
    const timer = setInterval(() => { void refresh() }, 15_000)
    return () => clearInterval(timer)
  }, [siteId]) // eslint-disable-line react-hooks/exhaustive-deps -- refresh closes over nothing that changes

  const phrase = phraseFor(action, siteName)
  const ready = target !== '' && confirm === phrase && !busy

  async function ask() {
    setBusy(true)
    setNote(null)
    try {
      const r = await fetch(`/api/sites/${siteId}/power`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-cc-danger': 'yes' },
        body: JSON.stringify({ target, action, confirm }),
      })
      const j = (await r.json().catch(() => ({}))) as { error?: string }
      setNote(r.ok ? t('asked') : (j.error ?? String(r.status)))
      if (r.ok) setConfirm('')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  if (loading) return null
  // nothing to show on a site whose collector was never granted power — which is every site by default
  if (targets.length === 0 && journal.length === 0) return null

  return (
    <section className="bg-surface border border-border rounded-xl p-4 space-y-3">
      <header>
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        <p className="text-xs text-text-muted mt-0.5">{t('intro')}</p>
      </header>

      {targets.length > 0 && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              {t('machine')}
              <select value={target} onChange={(e) => { setTarget(e.target.value); setConfirm('') }}
                className="bg-surface-2 border border-border rounded-lg px-2 py-1 text-sm text-text-primary">
                <option value="">{t('pick')}</option>
                {targets.map((x) => (
                  <option key={x.target} value={x.target}>
                    {x.label} · {x.target}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-text-muted">
              {t('action')}
              <select value={action} onChange={(e) => { setAction(e.target.value as Action); setConfirm('') }}
                className="bg-surface-2 border border-border rounded-lg px-2 py-1 text-sm text-text-primary">
                {ACTIONS.map((a) => <option key={a} value={a}>{t(`actions.${a}`)}</option>)}
              </select>
            </label>
          </div>

          {target !== '' && (
            <div className="space-y-2 border-l-2 border-warning pl-3">
              <p className="text-xs text-text-secondary">{t('typeThis', { phrase })}</p>
              <div className="flex flex-wrap items-center gap-2">
                <input value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder={phrase}
                  className="bg-surface-2 border border-border rounded-lg px-2 py-1 text-sm font-mono text-text-primary w-72" />
                <button type="button" disabled={!ready} onClick={() => void ask()}
                  className="px-3 py-1 rounded-lg text-sm bg-danger/15 text-danger border border-danger/40 disabled:opacity-40 disabled:cursor-not-allowed">
                  {t('ask')}
                </button>
              </div>
              <p className="text-xs text-text-muted">{t('thenWhat')}</p>
            </div>
          )}
          {note && <p className="text-xs text-text-secondary">{note}</p>}
        </div>
      )}

      {journal.length > 0 && (
        <div className="space-y-1">
          <h3 className="text-xs font-medium text-text-secondary">{t('journal')}</h3>
          <ul className="space-y-1">
            {journal.map((e) => (
              <li key={e.id} className="text-xs text-text-muted flex flex-wrap gap-x-2">
                <span className="font-mono">{new Date(e.requestedAt).toLocaleString()}</span>
                <span className="text-text-secondary">{t(`actions.${e.action}`)}</span>
                <span>{e.label}</span>
                <span className={STATUS_COLOR[e.status] ?? 'text-text-muted'}>{t(`statuses.${e.status}`)}</span>
                <span>{t('by', { who: e.requestedBy })}</span>
                {e.detail && <span className="text-text-muted">· {e.detail}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
