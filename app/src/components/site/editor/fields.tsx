'use client'

// Shared fields and a list editor for the site editor forms.
import type { ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Plus, Trash2 } from 'lucide-react'
import FieldLabel from '@/components/FieldLabel'

export function Field({ label, hint, children, className = '' }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return <label className={`block min-w-0 ${className}`}><FieldLabel label={label} hint={hint} />{children}</label>
}

/** Hint (site.edit.h.<key>) and dimmed example (site.edit.ph.<key>) for a site editor field, when they exist. */
export function useFieldHelp() {
  const t = useTranslations('site.edit')
  return {
    h: (k: string) => (t.has(`h.${k}`) ? t(`h.${k}`) : undefined),
    ph: (k: string) => (t.has(`ph.${k}`) ? t(`ph.${k}`) : undefined),
  }
}

export function Text({ value, onChange, placeholder, mono, list, disabled }: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; list?: string; disabled?: boolean }) {
  return <input className={`input-field ${mono ? 'font-mono' : ''} disabled:opacity-60 disabled:cursor-not-allowed`} disabled={disabled} value={value} placeholder={placeholder} list={list} onChange={e => onChange(e.target.value)} />
}

export function Num({ value, onChange }: { value: number | ''; onChange: (v: number | '') => void }) {
  return <input className="input-field font-mono" type="number" min={0} step="any" value={value} onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
}

export function Pick({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[] }) {
  return <select className="input-field" value={value} onChange={e => onChange(e.target.value)}>{options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
}

/** A list of records: each in a frame with its fields and a delete button, "Add" below. */
export function Rows<T>({ rows, onChange, make, addLabel, removeLabel, emptyLabel, fixed, children }: {
  rows: T[]; onChange: (rows: T[]) => void; make: () => T
  /** the list itself is kept elsewhere: rows can be edited, not added or removed */
  fixed?: boolean
  addLabel: string; removeLabel: string; emptyLabel: string
  children: (row: T, set: (patch: Partial<T>) => void, index: number) => ReactNode
}) {
  return (
    <div className="space-y-2">
      {rows.length === 0 && <div className="text-xs text-text-muted py-2">{emptyLabel}</div>}
      {rows.map((row, i) => (
        <div key={i} className="rounded-lg border border-border/60 bg-background/30 p-3 flex items-start gap-3">
          <div className="grid flex-1 min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {children(row, patch => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r))), i)}
          </div>
          {!fixed && <button aria-label={removeLabel} type="button" title={removeLabel} onClick={() => onChange(rows.filter((_, j) => j !== i))} className="mt-6 p-1.5 text-text-muted hover:text-red-400 shrink-0"><Trash2 size={14} /></button>}
        </div>
      ))}
      {!fixed && <button type="button" onClick={() => onChange([...rows, make()])} className="flex items-center gap-1 rounded-sm border border-border px-2.5 py-1.5 text-body text-text-muted hover:text-accent hover:border-accent/40 transition-colors">
        <Plus size={12} /> {addLabel}
      </button>}
    </div>
  )
}
