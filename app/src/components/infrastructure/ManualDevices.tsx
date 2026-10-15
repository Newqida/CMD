'use client'

// Оборудование, добавленное вручную: то, что CMD не видит сам (ИБП, роутер, патч-панель, KVM…).
// Список приходит с сервера; добавление, правка и удаление — через /api/infrastructure/devices (роль editor).

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { PackagePlus, Plus, Pencil, Trash2, X } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import { DEVICE_KINDS } from '@/lib/manualDevices'

export interface ManualDeviceRow {
  id: number; name: string; kind: string; model: string | null; location: string | null
  ip: string | null; mac: string | null; serial: string | null; notes: string | null
}
type Form = Record<'name' | 'kind' | 'model' | 'location' | 'ip' | 'mac' | 'serial' | 'notes', string>
const EMPTY: Form = { name: '', kind: 'other', model: '', location: '', ip: '', mac: '', serial: '', notes: '' }
const FIELDS = ['model', 'location', 'ip', 'mac', 'serial'] as const

export default function ManualDevices({ rows, canEdit }: { rows: ManualDeviceRow[]; canEdit: boolean }) {
  const t = useTranslations('infrastructure.manual')
  const tu = useTranslations('ui')
  const router = useRouter()
  const [form, setForm] = useState<Form | null>(null)
  const [editId, setEditId] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const open = (r?: ManualDeviceRow) => {
    setErr(null); setEditId(r?.id ?? null)
    setForm(r ? { name: r.name, kind: r.kind, model: r.model ?? '', location: r.location ?? '', ip: r.ip ?? '', mac: r.mac ?? '', serial: r.serial ?? '', notes: r.notes ?? '' } : { ...EMPTY })
  }
  const send = async (url: string, method: string, body?: Form) => {
    setBusy(true); setErr(null)
    try {
      const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined })
      if (!res.ok) { setErr((await res.json().catch(() => ({}))).error ?? String(res.status)); return false }
      router.refresh(); return true
    } catch (e) { setErr((e as Error).message); return false } finally { setBusy(false) }
  }
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!form) return
    if (await send(editId ? `/api/infrastructure/devices/${editId}` : '/api/infrastructure/devices', editId ? 'PATCH' : 'POST', form)) setForm(null)
  }
  const remove = async (r: ManualDeviceRow) => {
    if (confirm(t('confirmDelete', { name: r.name }))) await send(`/api/infrastructure/devices/${r.id}`, 'DELETE')
  }
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setForm(f => (f ? { ...f, [k]: e.target.value } : f))

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <PackagePlus size={16} className="ic-compute" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <InfoHint text={t('hint')} />
        {canEdit && !form && (
          <button type="button" onClick={() => open()} className="ml-auto flex items-center gap-1 rounded border border-accent/30 bg-accent/10 px-2.5 py-1 text-xs text-accent hover:bg-accent/20 transition-colors">
            <Plus size={12} /> {t('add')}
          </button>
        )}
      </div>

      {form && (
        <form onSubmit={save} className="mb-4 rounded-lg border border-border/60 bg-background/30 p-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block"><span className="input-label">{t('f.name')}</span><input className="input-field" value={form.name} onChange={set('name')} required maxLength={80} autoFocus /></label>
            <label className="block"><span className="input-label">{t('f.kind')}</span>
              <select className="input-field" value={form.kind} onChange={set('kind')}>{DEVICE_KINDS.map(k => <option key={k} value={k}>{t(`kind.${k}`)}</option>)}</select>
            </label>
            {FIELDS.map(k => (
              <label key={k} className="block"><span className="input-label">{t(`f.${k}`)}</span><input className="input-field" value={form[k]} onChange={set(k)} /></label>
            ))}
            <label className="block sm:col-span-2 lg:col-span-4"><span className="input-label">{t('f.notes')}</span><textarea className="input-field" rows={2} value={form.notes} onChange={set('notes')} maxLength={1000} /></label>
          </div>
          <div className="mt-3 flex items-center gap-2">
            <button type="submit" disabled={busy} className="rounded border border-accent/30 bg-accent/10 px-3 py-1.5 text-xs text-accent hover:bg-accent/20 disabled:opacity-50">{busy ? tu('saving') : tu('save')}</button>
            <button type="button" onClick={() => setForm(null)} className="flex items-center gap-1 rounded border border-border px-3 py-1.5 text-xs text-text-muted hover:text-text-primary"><X size={12} /> {tu('cancel')}</button>
            {err && <span className="text-xs text-red-400">{err}</span>}
          </div>
        </form>
      )}
      {!form && err && <div className="mb-2 text-xs text-red-400">{err}</div>}

      {rows.length === 0 ? (
        <div className="py-4 text-center text-xs text-text-muted">{t('empty')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-[0.6875rem] uppercase tracking-wide border-b border-border/60">
                {(['name', 'kind', ...FIELDS, 'notes'] as const).map(k => <th key={k} className="text-left font-medium py-1.5 pr-3 whitespace-nowrap">{t(`f.${k}`)}</th>)}
                {canEdit && <th className="py-1.5" />}
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="border-b border-border/30 align-top">
                  <td className="py-1.5 pr-3 text-text-primary font-medium whitespace-nowrap">{r.name}</td>
                  <td className="py-1.5 pr-3 text-text-muted whitespace-nowrap">{t(`kind.${(DEVICE_KINDS as readonly string[]).includes(r.kind) ? r.kind : 'other'}`)}</td>
                  {FIELDS.map(k => <td key={k} className="py-1.5 pr-3 font-mono text-text-primary whitespace-nowrap">{r[k] || <span className="text-text-muted">—</span>}</td>)}
                  <td className="py-1.5 pr-3 text-text-muted max-w-[24rem]">{r.notes || '—'}</td>
                  {canEdit && (
                    <td className="py-1.5 text-right whitespace-nowrap">
                      <button type="button" onClick={() => open(r)} title={tu('edit')} className="p-1 text-text-muted hover:text-accent"><Pencil size={13} /></button>
                      <button type="button" onClick={() => remove(r)} title={tu('delete')} disabled={busy} className="p-1 text-text-muted hover:text-red-400"><Trash2 size={13} /></button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
