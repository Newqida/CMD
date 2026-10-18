'use client'

// One form for every registry entity, built from its field list (lib/registry/fields.ts): create when `record`
// is absent, edit otherwise. References are picked from `options`; `fixed` values (e.g. the device of a new
// interface) are sent without a control. JSON fields (metrics, layout) are edited on the Site page, not here.
import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import Modal from '@/components/Modal'
import { FIELDS, type Entity, type Field } from '@/lib/registry/fields'
import { call } from './api'

export type RefOptions = Partial<Record<string, { id: number; label: string }[]>>

const INPUT = 'w-full bg-background border border-border rounded px-2.5 py-1.5 text-body text-text-primary focus:border-accent'

function initialValue(f: Field, record?: Record<string, unknown>): string | boolean {
  const v = record?.[f.name]
  if (f.type === 'bool') return typeof v === 'boolean' ? v : f.default
  if (f.type === 'tags' || f.type === 'ips') return Array.isArray(v) ? v.join(', ') : ''
  if (v === null || v === undefined) return f.type === 'enum' ? f.default : ''
  return String(v)
}

function toBody(f: Field, v: string | boolean): unknown {
  if (f.type === 'bool') return v
  const s = String(v)
  if (f.type === 'int' || f.type === 'float' || f.type === 'ref') return s === '' ? null : Number(s)
  if (f.type === 'tags' || f.type === 'ips') return s
  return s
}

export default function EntityForm({ entity, record, options = {}, fixed = {}, onClose, onSaved }: {
  entity: Entity
  record?: Record<string, unknown> & { id: number }
  options?: RefOptions
  fixed?: Record<string, unknown>
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations('registry')
  const fields = FIELDS[entity].filter((f) => f.type !== 'json' && !(f.name in fixed))
  const [form, setForm] = useState<Record<string, string | boolean>>(() => Object.fromEntries(fields.map((f) => [f.name, initialValue(f, record)])))
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const body: Record<string, unknown> = { ...fixed }
    for (const f of fields) {
      const v = form[f.name]
      // on edit send only what changed
      if (record && v === initialValue(f, record)) continue
      body[f.name] = toBody(f, v)
    }
    const r = record ? await call('PATCH', `/api/registry/${entity}/${record.id}`, body) : await call('POST', `/api/registry/${entity}`, body)
    setSaving(false)
    if (!r.ok) { setError(r.error); return }
    onSaved()
    onClose()
  }

  const label = (f: Field) => t(`f.${f.name}` as 'f.name')
  return (
    <Modal onClose={saving ? undefined : onClose} label={`${t(record ? 'edit' : 'add')} ${t(`e.${entity}` as 'e.device')}`}
      className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-surface border border-border rounded-lg p-5">
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-text-primary text-base">{t(record ? 'edit' : 'add')} {t(`e.${entity}` as 'e.device')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {fields.map((f) => {
            const id = `ef-${entity}-${f.name}`
            const v = form[f.name]
            const set = (x: string | boolean) => setForm((s) => ({ ...s, [f.name]: x }))
            const wide = f.type === 'text' && f.multiline
            return (
              <div key={f.name} className={wide ? 'sm:col-span-2' : undefined}>
                {f.type === 'bool' ? (
                  <label htmlFor={id} className="flex items-center gap-2 text-body text-text-primary pt-5">
                    <input id={id} type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />
                    {label(f)}
                  </label>
                ) : (
                  <>
                    <label htmlFor={id} className="text-text-muted text-xs block mb-1">{label(f)}{'required' in f && f.required ? ' *' : ''}</label>
                    {f.type === 'enum' ? (
                      <select id={id} value={String(v)} onChange={(e) => set(e.target.value)} className={INPUT}>
                        {f.values.map((o) => <option key={o} value={o}>{o ? t(`v.${o}` as 'v.other') : '—'}</option>)}
                      </select>
                    ) : f.type === 'ref' ? (
                      <select id={id} value={String(v)} onChange={(e) => set(e.target.value)} className={INPUT} required={f.required}>
                        <option value="">—</option>
                        {(options[f.name] ?? []).filter((o) => !(entity === 'location' && f.name === 'parentId' && o.id === record?.id))
                          .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
                    ) : f.type === 'text' && f.multiline ? (
                      <textarea id={id} value={String(v)} onChange={(e) => set(e.target.value)} rows={4} className={`${INPUT} resize-y`} />
                    ) : (
                      <input id={id} value={String(v)} onChange={(e) => set(e.target.value)} className={`${INPUT} ${f.type === 'mac' || f.type === 'slug' || f.type === 'ips' ? 'font-mono' : ''}`}
                        inputMode={f.type === 'int' || f.type === 'float' ? 'decimal' : undefined} required={'required' in f && f.required} />
                    )}
                  </>
                )}
              </div>
            )
          })}
        </div>
        {error && <div role="alert" className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2">{t('failed', { e: error })}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={saving} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded hover:text-text-primary transition-colors">{t('cancel')}</button>
          <button type="submit" disabled={saving} className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded hover:bg-accent/20 transition-colors disabled:opacity-50">{t('save')}</button>
        </div>
      </form>
    </Modal>
  )
}
