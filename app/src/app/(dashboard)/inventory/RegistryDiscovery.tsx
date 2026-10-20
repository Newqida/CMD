'use client'

// What discovery found and the registry does not have, or has differently (lib/registry/discovery.ts):
// new / missing / differs, each with Accept or Ignore. In automatic mode most of it is applied by itself
// and only what needs a person stays here; admins switch the mode.
import InfoHint from '@/components/InfoHint'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Check, X } from 'lucide-react'
import { call, useJson } from '@/components/registry/api'

interface Proposal { key: string; type: 'new' | 'mismatch' | 'missing'; source: string; summary: string }
interface Resp { mode: 'auto' | 'manual'; proposals: Proposal[] }

const TYPE_KEY = { new: 'dNew', missing: 'dMissing', mismatch: 'dMismatch' } as const

export default function RegistryDiscovery({ canEdit, isAdmin, onChange }: { canEdit: boolean; isAdmin: boolean; onChange: () => void }) {
  const t = useTranslations('registry')
  const { data, error, reload } = useJson<Resp>('/api/registry/discovery')
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function act(body: Record<string, string>) {
    setBusy(true)
    const r = await call<{ failed?: string[] }>('POST', '/api/registry/discovery', body)
    setBusy(false)
    setMsg(!r.ok ? t('failed', { e: r.error }) : r.data.failed?.length ? t('failed', { e: r.data.failed.join('; ') }) : null)
    reload(); onChange()
  }
  async function setMode(mode: 'auto' | 'manual') {
    const r = await call('PUT', '/api/registry/discovery', { mode })
    if (!r.ok) setMsg(t('failed', { e: r.error }))
    reload()
  }

  if (error) return <p role="alert" className="text-body text-red-400">{t('failed', { e: error })}</p>
  if (!data) return <p className="text-body text-text-muted">…</p>
  const groups = (['new', 'mismatch', 'missing'] as const).map((k) => ({ k, items: data.proposals.filter((p) => p.type === k) })).filter((g) => g.items.length)

  return (
    <div className="space-y-3">
      <div className="bg-surface border border-border rounded-lg p-3 flex flex-wrap items-center gap-3">
        <span className="mr-auto"><InfoHint text={t('discoveryHint')} /></span>
        <label className="text-xs text-text-muted flex items-center gap-2">{t('mode')}
          <select value={data.mode} disabled={!isAdmin} onChange={(e) => setMode(e.target.value as 'auto' | 'manual')}
            className="bg-background border border-border rounded-sm px-2 py-1 text-xs text-text-primary">
            <option value="manual">{t('modeManual')}</option>
            <option value="auto">{t('modeAuto')}</option>
          </select>
        </label>
        {canEdit && data.proposals.length > 1 && (
          <button disabled={busy} onClick={() => act({ action: 'apply-all' })} className="px-2.5 py-1 rounded-sm border border-accent/30 text-accent text-xs hover:bg-accent/10 disabled:opacity-50">{t('acceptAll')}</button>
        )}
      </div>
      {msg && <p role="alert" className="text-body text-red-400">{msg}</p>}
      {groups.length === 0 ? <p className="text-body text-text-muted bg-surface border border-border rounded-lg p-4">{t('noDiscovery')}</p> : groups.map((g) => (
        <section key={g.k} className="bg-surface border border-border rounded-lg">
          <h3 className="px-3 pt-3 pb-1 text-sm font-medium text-text-primary">{t(TYPE_KEY[g.k])} · {g.items.length}</h3>
          <ul>
            {g.items.map((p) => (
              <li key={p.key} className="flex items-center gap-2 px-3 py-2 border-t border-border/50">
                <span className="text-xs text-text-muted w-20 shrink-0">{p.source}</span>
                <span className="text-body text-text-primary flex-1 min-w-0 wrap-break-word">{p.summary}</span>
                {canEdit && (
                  <>
                    <button disabled={busy} onClick={() => act({ key: p.key, action: 'apply' })} className="p-1.5 text-accent hover:bg-accent/10 rounded-sm disabled:opacity-50" aria-label={t('accept')} title={t('accept')}><Check size={14} /></button>
                    <button disabled={busy} onClick={() => act({ key: p.key, action: 'ignore' })} className="p-1.5 text-text-muted hover:text-text-primary rounded-sm disabled:opacity-50" aria-label={t('ignore')} title={t('ignore')}><X size={14} /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
