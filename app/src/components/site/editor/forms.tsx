'use client'

// Site editor section forms. Each receives the section value and returns the changed one through onChange;
// unknown record fields (e.g. server cards and USB links) are left alone — edit them in JSON mode.

import InfoHint from '@/components/InfoHint'
import { useTranslations } from 'next-intl'
import { BACKEND_KINDS, DEVICE_KINDS } from '@/lib/site/schema'
import { Field, Num, Pick, Rows, Text, useFieldHelp } from './fields'

export interface EditorMeta {
  modules: string[]
  templates: { id: string; kind: string; name: string }[]
  guests: { vmid: number; name: string }[]
  /** label values the metric store has (instance, ipmiJob, ipmiInstance, enclosure, switch): offered in the rack form */
  labels?: Record<string, string[]>
  /** the host's own instance — what an empty server instance falls back to */
  prometheusInstance?: string
  /** Inventory supplies the rack / names the devices: the rack form edits those, and cannot add or remove */
  registry?: { rack: boolean; devices: boolean }
}
interface FormProps<T> { value: T; onChange: (v: T) => void; meta: EditorMeta }
type Rec = Record<string, unknown>
const s = (x: unknown) => (typeof x === 'string' ? x : x == null ? '' : String(x))

export function ModulesForm({ value, onChange, meta }: FormProps<Record<string, boolean>>) {
  const t = useTranslations('site')
  return (
    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
      {meta.modules.map(id => {
        const on = value[id] !== false
        return (
          <label key={id} className="flex items-start gap-3 rounded-lg border border-border/60 bg-background/30 px-3 py-2 cursor-pointer">
            <input type="checkbox" className="mt-1 accent-[rgb(var(--accent))]" checked={on} onChange={e => onChange({ ...value, [id]: e.target.checked })} />
            <span className="min-w-0">
              <span className="block font-mono text-body text-text-primary">{id}</span>
              <span className="block text-xs text-text-muted">{t(`mod.gives.${id}`)}</span>
            </span>
          </label>
        )
      })}
    </div>
  )
}

interface Service { domain: string; title: string; backend: { kind: string; vmid?: number | ''; port?: number | '' } }
export function ServicesForm({ value, onChange, meta }: FormProps<Service[]>) {
  const t = useTranslations('site.edit')
  const { h, ph } = useFieldHelp()
  return (
    <Rows<Service> rows={value} onChange={onChange} make={() => ({ domain: '', title: '', backend: { kind: 'guest', vmid: '', port: '' } })} addLabel={t('add')} removeLabel={t('remove')} emptyLabel={t('none')}>
      {(r, set) => (
        <>
          <Field label={t('f.domain')} hint={h('domain')}><Text mono value={r.domain} onChange={domain => set({ domain })} placeholder={ph('domain')} /></Field>
          <Field label={t('f.title')} hint={h('title')}><Text value={r.title} onChange={title => set({ title })} placeholder={ph('title')} /></Field>
          <Field label={t('f.backend')} hint={h('backend')}>
            <Pick value={r.backend.kind} onChange={kind => set({ backend: { ...r.backend, kind } })} options={BACKEND_KINDS.map(k => ({ value: k, label: t(`backend.${k}`) }))} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            {r.backend.kind === 'guest' && (
              <Field label={t('f.guest')} hint={h('guest')}>
                <Pick value={s(r.backend.vmid)} onChange={v => set({ backend: { ...r.backend, vmid: v === '' ? '' : Number(v) } })}
                  options={[{ value: '', label: '—' }, ...meta.guests.map(g => ({ value: String(g.vmid), label: `${g.vmid} · ${g.name}` })),
                    ...(r.backend.vmid && !meta.guests.some(g => g.vmid === r.backend.vmid) ? [{ value: String(r.backend.vmid), label: String(r.backend.vmid) }] : [])]} />
              </Field>
            )}
            {r.backend.kind !== 'static' && <Field label={t('f.port')} hint={h('port')}><Num value={r.backend.port ?? ''} onChange={port => set({ backend: { ...r.backend, port } })} /></Field>}
          </div>
        </>
      )}
    </Rows>
  )
}

interface Device extends Rec { id: string; kind: string; name: string; ip?: string; macs?: string[] }
export function DevicesForm({ value, onChange }: FormProps<Device[]>) {
  const t = useTranslations('site.edit')
  const { h, ph } = useFieldHelp()
  return (
    <Rows<Device> rows={value} onChange={onChange} make={() => ({ id: '', kind: 'other', name: '' })} addLabel={t('add')} removeLabel={t('remove')} emptyLabel={t('none')}>
      {(r, set) => (
        <>
          <Field label={t('f.id')} hint={h('id')}><Text mono value={r.id} onChange={id => set({ id })} placeholder={ph('id')} /></Field>
          <Field label={t('f.name')} hint={h('name')}><Text value={r.name} onChange={name => set({ name })} placeholder={ph('name')} /></Field>
          <Field label={t('f.kind')} hint={h('kind')}><Pick value={r.kind} onChange={kind => set({ kind })} options={DEVICE_KINDS.map(k => ({ value: k, label: t(`dkind.${k}`) }))} /></Field>
          <Field label={t('f.ip')} hint={h('ip')}><Text mono value={r.ip ?? ''} onChange={ip => set({ ip })} placeholder={ph('ip')} /></Field>
          <Field label={t('f.macs')} hint={h('macs')} className="sm:col-span-2 lg:col-span-4"><Text mono value={(r.macs ?? []).join(', ')} onChange={v => set({ macs: v.split(/[\s,;]+/).filter(Boolean) })} /></Field>
        </>
      )}
    </Rows>
  )
}

interface RackRow extends Rec { device: string; template: string; title?: string; attachedTo?: string; pool?: string; raid?: string; fanControl?: boolean; metrics?: Record<string, unknown> }
const METRIC_KEYS: Record<string, string[]> = { server: ['instance', 'ipmiJob', 'ipmiInstance', 'enclosure'], shelf: ['enclosure'], switch: ['switch'] }
export function RackForm({ value, onChange, meta }: FormProps<RackRow[]>) {
  const t = useTranslations('site.edit')
  const { h, ph } = useFieldHelp()
  const kindOf = (tpl: string) => meta.templates.find(x => x.id === tpl)?.kind ?? ''
  return (
    <Rows<RackRow> rows={value} onChange={onChange} make={() => ({ device: '', template: meta.templates[0]?.id ?? '' })} fixed={meta.registry?.rack} addLabel={t('add')} removeLabel={t('remove')} emptyLabel={t('none')}>
      {(r, set) => {
        const kind = kindOf(r.template)
        // what an empty field means: the collector's own default, shown so nobody has to guess
        const auto: Record<string, string> = {
          instance: meta.prometheusInstance || '', ipmiJob: 'ipmi',
          ipmiInstance: (meta.labels?.ipmiInstance ?? []).length > 1 ? '' : (meta.labels?.ipmiInstance?.[0] ?? ''),
        }
        const metric = (k: string) => {
          const found = meta.labels?.[k] ?? []
          return (
            <Field key={k} label={t(`m.${k}`)} hint={h(`m.${k}`)}>
              <Text mono value={s(r.metrics?.[k])} onChange={v => set({ metrics: { ...(r.metrics ?? {}), [k]: v } })}
                placeholder={auto[k] ? t('autoValue', { v: auto[k] }) : t('autoEmpty')} list={found.length ? `labels-${k}` : undefined} />
              {found.length > 0 && <datalist id={`labels-${k}`}>{found.map(v => <option key={v} value={v} />)}</datalist>}
            </Field>
          )
        }
        const keys = METRIC_KEYS[kind] ?? []
        const advanced = keys.length > 0 || kind === 'server'
        const anySet = keys.some(k => s(r.metrics?.[k])) || !!r.raid || r.fanControl === true
        return (
          <>
            <Field label={t('f.device')} hint={h('device')}><Text mono value={r.device} onChange={device => set({ device })} placeholder={ph('device')} disabled={meta.registry?.rack} /></Field>
            <Field label={t('f.template')} hint={h('template')}><Pick value={r.template} onChange={template => set({ template })} options={meta.templates.map(x => ({ value: x.id, label: `${x.name} · ${t(`tkind.${x.kind}`)}` }))} /></Field>
            <Field label={t('f.caption')} hint={h('caption')} className="sm:col-span-2"><Text value={r.title ?? ''} onChange={title => set({ title })} placeholder={ph('caption')} /></Field>
            {advanced && (
              <details open={anySet} className="sm:col-span-2 lg:col-span-4 group">
                <summary className="cursor-pointer select-none text-xs text-text-muted hover:text-accent">{t('advanced')}</summary>
                <p className="mt-1 text-xs text-text-muted">{t('advancedHint')}</p>
                <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {keys.map(metric)}
                  {kind === 'server' && <Field label={t('f.raid')} hint={h('raid')}><Text value={r.raid ?? ''} onChange={raid => set({ raid })} placeholder={ph('raid')} /></Field>}
                  {kind === 'server' && (
                    <label className="flex items-start gap-2 text-body text-text-primary sm:col-span-2 cursor-pointer">
                      <input type="checkbox" className="mt-0.5 accent-[rgb(var(--accent))]" checked={r.fanControl === true} onChange={e => set({ fanControl: e.target.checked })} />
                      <span className="flex items-center gap-1.5">{t('f.fanControl')} <InfoHint text={t('f.fanControlHint')} /></span>
                    </label>
                  )}
                </div>
              </details>
            )}
            {kind === 'shelf' && (
              <>
                <Field label={t('f.attachedTo')} hint={h('attachedTo')}>
                  <Pick value={r.attachedTo ?? ''} onChange={attachedTo => set({ attachedTo })} options={[{ value: '', label: t('auto') }, ...value.filter(x => kindOf(x.template) === 'server' && x.device).map(x => ({ value: x.device, label: x.device }))]} />
                </Field>
                <Field label={t('f.pool')} hint={h('pool')}><Text mono value={r.pool ?? ''} onChange={pool => set({ pool })} placeholder={ph('pool')} /></Field>
              </>
            )}
          </>
        )
      }}
    </Rows>
  )
}

interface Tile extends Rec { title: string; query: string; unit?: string; warn?: number | ''; bad?: number | ''; decimals?: number | '' }
export function CustomTilesForm({ value, onChange }: FormProps<Tile[]>) {
  const t = useTranslations('site.edit')
  const { h, ph } = useFieldHelp()
  return (
    <Rows<Tile> rows={value ?? []} onChange={onChange} make={() => ({ title: '', query: '', unit: '' })} addLabel={t('add')} removeLabel={t('remove')} emptyLabel={t('none')}>
      {(r, set) => (
        <>
          <Field label={t('f.title')} hint={h('title')}><Text value={r.title} onChange={title => set({ title })} placeholder={ph('title')} /></Field>
          <Field label={t('f.unit')} hint={h('unit')}><Text value={r.unit ?? ''} onChange={unit => set({ unit })} placeholder={ph('unit')} /></Field>
          <Field label={t('f.warn')} hint={h('warn')}><Num value={r.warn ?? ''} onChange={warn => set({ warn })} /></Field>
          <Field label={t('f.bad')} hint={h('bad')}><Num value={r.bad ?? ''} onChange={bad => set({ bad })} /></Field>
          <Field label={t('f.query')} hint={h('query')} className="sm:col-span-2 lg:col-span-4"><Text mono value={r.query} onChange={query => set({ query })} placeholder={ph('query')} /></Field>
        </>
      )}
    </Rows>
  )
}

interface Electricity { price?: number | ''; currency?: string }
export function ElectricityForm({ value, onChange }: FormProps<Electricity>) {
  const t = useTranslations('site.edit')
  const { h, ph } = useFieldHelp()
  const v = value ?? {}
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 max-w-md">
      <Field label={t('f.price')} hint={h('price')}><Num value={v.price ?? ''} onChange={price => onChange({ ...v, price })} /></Field>
      <Field label={t('f.currency')} hint={h('currency')}><Text value={v.currency ?? ''} onChange={currency => onChange({ ...v, currency })} placeholder={ph('currency')} /></Field>
    </div>
  )
}

/** A section as JSON text — for fields that the form does not have and for sections without a form. */
export function JsonForm({ text, onChange, error }: { text: string; onChange: (v: string) => void; error: string | null }) {
  return (
    <div>
      <textarea className="input-field font-mono text-body leading-relaxed" rows={Math.min(28, Math.max(8, text.split('\n').length + 1))} spellCheck={false} value={text} onChange={e => onChange(e.target.value)} />
      {error && <div className="mt-1 text-body text-red-400">{error}</div>}
    </div>
  )
}
