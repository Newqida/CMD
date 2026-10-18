'use client'

// The registry journal: who (a user or a discovery source) changed what, newest first; admins can roll back.
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Undo2 } from 'lucide-react'
import { call, useJson } from '@/components/registry/api'

interface Entry { id: number; action: string; entityType: string; entityId: number | null; description: string; actor: string | null; createdAt: string }

export default function RegistryJournal({ isAdmin }: { isAdmin: boolean }) {
  const t = useTranslations('registry')
  const { data, error, reload } = useJson<Entry[]>('/api/registry/journal?limit=200')
  const [msg, setMsg] = useState<string | null>(null)

  async function undo(id: number) {
    const r = await call('POST', `/api/registry/journal/${id}`)
    setMsg(r.ok ? null : t('failed', { e: r.error }))
    reload()
  }

  if (error) return <p role="alert" className="text-body text-red-400">{t('failed', { e: error })}</p>
  if (!data) return <p className="text-body text-text-muted">…</p>
  if (data.length === 0) return <p className="text-body text-text-muted bg-surface border border-border rounded-lg p-4">{t('journalEmpty')}</p>
  return (
    <section className="bg-surface border border-border rounded-lg overflow-x-auto">
      {msg && <p role="alert" className="text-body text-red-400 px-3 pt-3">{msg}</p>}
      <table className="w-full text-body">
        <thead>
          <tr className="text-left text-xs text-text-muted border-b border-border">
            <th className="px-3 py-2 font-normal">{t('when')}</th>
            <th className="px-3 py-2 font-normal">{t('who')}</th>
            <th className="px-3 py-2 font-normal">{t('what')}</th>
            {isAdmin && <th className="px-3 py-2" />}
          </tr>
        </thead>
        <tbody>
          {data.map((e) => (
            <tr key={e.id} className="border-b border-border/50">
              <td className="px-3 py-2 text-xs text-text-muted whitespace-nowrap tabular-nums">{new Date(e.createdAt).toLocaleString()}</td>
              <td className="px-3 py-2 text-xs text-text-muted">{e.actor ?? '—'}</td>
              <td className="px-3 py-2 text-xs">
                <span className="text-text-muted">{e.action === 'rollback' ? t('rollback') : t(`v.${e.action}` as 'v.create')} · </span>
                <span className="text-text-primary">{e.description}</span>
              </td>
              {isAdmin && (
                <td className="px-3 py-2 text-right">
                  {e.action !== 'rollback' && (
                    <button onClick={() => undo(e.id)} className="p-1.5 text-text-muted hover:text-text-primary" aria-label={t('rollback')} title={t('rollback')}><Undo2 size={13} /></button>
                  )}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
