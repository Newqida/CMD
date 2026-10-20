'use client'

// A create/edit form for a simple record (script, wiki article): fields described as data, one submit path.
// Tags are typed comma-separated and sent as a list. A failed save stays on the page with the error
// instead of navigating away as if it had worked.
import { useTranslations } from 'next-intl'
import { useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'

export interface FieldDef {
  name: string
  /** ui.* key of the label */
  labelKey: string
  kind: 'text' | 'select' | 'textarea' | 'tags'
  options?: string[]
  placeholder?: string
  /** ui.* key of a placeholder, when it is text for people rather than an example */
  placeholderKey?: string
  required?: boolean
  rows?: number
  mono?: boolean
  wide?: boolean   // takes the full row
}

interface Props {
  fields: FieldDef[]
  initial: Record<string, string>
  endpoint: string
  method: 'POST' | 'PATCH'
  backTo: string
  /** ui.* key of the submit button */
  submitKey: string
}

const INPUT = 'w-full bg-background border border-border rounded-sm px-3 py-2 text-body text-text-primary focus:outline-hidden focus:border-accent'

export default function RecordForm({ fields, initial, endpoint, method, backTo, submitKey }: Props) {
  const tu = useTranslations('ui')
  const router = useRouter()
  const [form, setForm] = useState<Record<string, string>>(initial)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const body: Record<string, unknown> = { ...form }
    for (const f of fields) if (f.kind === 'tags') body[f.name] = (form[f.name] ?? '').split(',').map((t) => t.trim()).filter(Boolean)
    try {
      const res = await fetch(endpoint, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!res.ok) {
        setError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${res.status}`)
        setSaving(false)
        return
      }
      router.push(backTo)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <form onSubmit={submit} className="space-y-4">
        <div className="bg-surface border border-border rounded-sm p-6 space-y-4">
          <div className="grid grid-cols-2 gap-4">
            {fields.map((f) => {
              const id = `rf-${f.name}`
              const ph = f.placeholderKey ? tu(f.placeholderKey) : f.placeholder
              return (
                <div key={f.name} className={f.wide ? 'col-span-2' : undefined}>
                  <label htmlFor={id} className="text-text-muted text-xs block mb-1">{tu(f.labelKey)}</label>
                  {f.kind === 'select' ? (
                    <select id={id} value={form[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} className={INPUT}>
                      {(f.options ?? []).map((o) => <option key={o} value={o}>{o}</option>)}
                    </select>
                  ) : f.kind === 'textarea' ? (
                    <textarea id={id} value={form[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)} rows={f.rows ?? 12}
                      placeholder={ph} required={f.required} className={`${INPUT} ${f.mono ? 'font-mono' : ''} resize-none`} />
                  ) : (
                    <input id={id} value={form[f.name] ?? ''} onChange={(e) => set(f.name, e.target.value)}
                      placeholder={ph} required={f.required} className={INPUT} />
                  )}
                </div>
              )
            })}
          </div>
        </div>

        {error && <div role="alert" className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded-sm px-3 py-2">{error}</div>}

        <div className="flex gap-3">
          <button type="submit" disabled={saving}
            className="px-4 py-2 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 transition-colors disabled:opacity-50">
            {saving ? tu('saving') : tu(submitKey)}
          </button>
          <button type="button" onClick={() => router.back()}
            className="px-4 py-2 border border-border text-text-muted text-xs rounded-sm hover:text-text-primary transition-colors">
            {tu('cancel')}
          </button>
        </div>
      </form>
    </div>
  )
}
