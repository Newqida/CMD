'use client'

// One form for every registry entity, built from its field list (lib/registry/fields.ts): create when `record`
// is absent, edit otherwise. References are picked from `options`; `fixed` values (e.g. the device of a new
// interface) are sent without a control. JSON fields (metrics, layout) are edited on the Site page, not here.
import { useState, type FormEvent } from 'react'
import { useTranslations } from 'next-intl'
import Modal from '@/components/Modal'
import { FIELDS, type Entity, type Field } from '@/lib/registry/fields'
import { TEMPLATES } from '@/lib/devices'
import { freeSlot, mountable, type Standing } from '@/lib/registry/rackSpace'
import UnitPicker from './UnitPicker'
import DeviceFace, { TowerFace, U_PX } from './DeviceFace'
import { call } from './api'

export interface RefOption {
  id: number; label: string
  /** a location: the one it is in; a rack: where it stands and how high it is */
  parentId?: number | null; locationId?: number; heightU?: number
}
export type RefOptions = Partial<Record<string, RefOption[]>>

/** the location itself and everything inside it */
function placesIn(locations: RefOption[], id: number): Set<number> {
  const out = new Set([id])
  for (let grew = true; grew;) { grew = false; for (const l of locations) if (l.parentId != null && out.has(l.parentId) && !out.has(l.id)) { out.add(l.id); grew = true } }
  return out
}

// fields that are rarely needed — folded under "More fields" so the form shows what matters first
const ADVANCED: Partial<Record<Entity, string[]>> = {
  location: ['slug', 'address', 'notes'],
  rack: ['notes'],
  device: ['slug', 'manufacturer', 'model', 'serial', 'assetTag', 'face', 'tags', 'notes'],
  component: ['manufacturer', 'wwn', 'notes'],
  cable: ['notes'],
}
const ROLE_OF_KIND: Record<string, string> = { server: 'server', tower: 'server', blade: 'server', shelf: 'storage', switch: 'switch', router: 'router', patch: 'patch', ap: 'ap', ups: 'ups', pdu: 'pdu' }
const CYR: Record<string, string> = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'c', ч: 'ch', ш: 'sh', щ: 'sch', ы: 'y', э: 'e', ю: 'yu', я: 'ya', ą: 'a', ć: 'c', ę: 'e', ł: 'l', ń: 'n', ó: 'o', ś: 's', ź: 'z', ż: 'z' }
/** "Dell R610 #2" → "dell-r610-2" (the identifier is derived from the name until the user edits it) */
const slugify = (name: string) => name.toLowerCase().split('').map((c) => CYR[c] ?? c).join('').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64)

const INPUT = 'w-full bg-background border border-border rounded-sm px-2.5 py-1.5 text-body text-text-primary focus:border-accent'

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

export default function EntityForm({ entity, record, preset, options = {}, fixed = {}, devices = [], onClose, onSaved }: {
  entity: Entity
  record?: Record<string, unknown> & { id: number }
  /** what a new record starts with; everything stays editable */
  preset?: Record<string, unknown>
  options?: RefOptions
  fixed?: Record<string, unknown>
  /** a device: what already stands in the racks, so that two do not end up in one place */
  devices?: Standing[]
  onClose: () => void
  onSaved: () => void
}) {
  const t = useTranslations('registry')
  // the place on a shelf is not asked: the first free one is taken, and the box is moved along it on the rack drawing
  const fields = FIELDS[entity].filter((f) => f.type !== 'json' && f.name !== 'rackSlot' && !(f.name in fixed))
  const [form, setForm] = useState<Record<string, string | boolean>>(() => {
    const start = Object.fromEntries(fields.map((f) => [f.name, initialValue(f, record ?? preset)]))
    // a rack named with no place: it stands where the rack does
    if (entity === 'device' && start.rackId && !start.locationId) start.locationId = String((options.rackId ?? []).find((r) => String(r.id) === start.rackId)?.locationId ?? '')
    return start
  })
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [slugTouched, setSlugTouched] = useState(!!record)
  const advanced = new Set(ADVANCED[entity] ?? [])
  const [more, setMore] = useState(false)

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
  // short "what / where it shows" next to the label, and a dimmed example inside the field (registry.h / registry.ph)
  const hint = (f: Field) => (t.has(`h.${entity}.${f.name}` as 'h.device.name') ? t(`h.${entity}.${f.name}` as 'h.device.name') : '')
  const example = (f: Field) => (t.has(`ph.${entity}.${f.name}` as 'ph.device.name') ? t(`ph.${entity}.${f.name}` as 'ph.device.name') : undefined)
  // ── a device's place: only the racks of the chosen location, only the units nobody stands in ──
  const standing = (rackId: number) => devices.filter((d) => d.rackId === rackId)
  const placing = (s: typeof form): Standing => ({
    id: record?.id ?? 0, name: String(s.name ?? ''), templateId: String(s.templateId ?? '') || null, positionU: null, rackSlot: (record?.rackSlot as number | null | undefined) ?? null,
    face: String(s.face ?? '') || null, rackId: s.rackId ? Number(s.rackId) : null,
  })
  const racksOf = (locationId: string | boolean | undefined) => {
    const all = options.rackId ?? []
    if (!locationId) return all
    const inside = placesIn(options.locationId ?? [], Number(locationId))
    return all.filter((r) => r.locationId === undefined || inside.has(r.locationId))
  }
  const pickPlace = (name: 'locationId' | 'rackId', v: string) => setForm((s) => {
    if (name === 'rackId') {
      const at = (options.rackId ?? []).find((r) => String(r.id) === v)?.locationId
      return { ...s, rackId: v, positionU: '', ...(at !== undefined ? { locationId: String(at) } : {}) }
    }
    const keep = racksOf(v).some((r) => String(r.id) === s.rackId)
    return { ...s, locationId: v, ...(keep ? {} : { rackId: '', positionU: '' }) }
  })
  // choosing a template fills the maker, the model and the role when they are still empty
  const pickTemplate = (tplId: string) => setForm((s) => {
    const tpl = TEMPLATES[tplId]
    if (!tpl) return { ...s, templateId: tplId }
    // the unit chosen for the last model may be taken for this one
    const u = s.positionU ? Number(s.positionU) : null
    const rack = (options.rackId ?? []).find((r) => String(r.id) === s.rackId)
    const fits = u !== null && mountable(tplId) && rack && freeSlot(standing(rack.id), { ...placing(s), templateId: tplId }, u, rack.heightU ?? 48) !== null
    return {
      ...s, templateId: tplId, ...('positionU' in s ? { positionU: fits ? s.positionU : '' } : {}),
      manufacturer: s.manufacturer || tpl.vendor, model: s.model || tpl.model,
      role: s.role && s.role !== 'other' ? s.role : ROLE_OF_KIND[tpl.kind] ?? s.role,
    }
  })
  const renderField = (f: Field) => {
            const id = `ef-${entity}-${f.name}`
            const v = form[f.name]
            const set = (x: string | boolean) => setForm((s) => ({
              ...s, [f.name]: x,
              // a new record's identifier follows its name until edited by hand
              ...(f.name === 'name' && !slugTouched && 'slug' in s ? { slug: slugify(String(x)) } : {}),
            }))
            const wide = (f.type === 'text' && f.multiline) || (entity === 'device' && f.name === 'templateId')
            if (entity === 'device' && f.name === 'positionU') {
              const rack = (options.rackId ?? []).find((r) => String(r.id) === form.rackId)
              // no rack, or a tower: nothing to choose, it stands on the floor
              if (!rack) return null
              if (!mountable(String(form.templateId) || null)) return <p key={f.name} className="text-xs text-text-muted sm:col-span-2">{t('towerBeside')}</p>
              return (
                <div key={f.name} className="sm:col-span-2">
                  <span className="text-xs block mb-1 text-text-muted">{label(f)}</span>
                  <UnitPicker heightU={rack.heightU ?? 48} devices={standing(rack.id)} device={placing(form)} value={v === '' ? null : Number(v)} onChange={(u) => set(u === null ? '' : String(u))} />
                </div>
              )
            }
            const refs = entity === 'device' && f.name === 'rackId' ? racksOf(form.locationId) : options[f.name] ?? []
            return (
              <div key={f.name} className={wide ? 'sm:col-span-2' : undefined}>
                {f.type === 'bool' ? (
                  <label htmlFor={id} className="flex items-center gap-2 text-body text-text-primary pt-5">
                    <input id={id} type="checkbox" checked={v === true} onChange={(e) => set(e.target.checked)} />
                    {label(f)}
                    {hint(f) && <span className="text-[11px] text-text-muted">| {hint(f)}</span>}
                  </label>
                ) : (
                  <>
                    <label htmlFor={id} className="text-xs block mb-1">
                      <span className="text-text-muted">{label(f)}{'required' in f && f.required ? ' *' : ''}</span>
                      {hint(f) && <span className="text-[11px] text-text-muted"> | {hint(f)}</span>}
                    </label>
                    {entity === 'device' && f.name === 'templateId' ? (
                      <TemplatePicker id={id} value={String(v)} onChange={pickTemplate} none={t('noTemplate')} vendorLabel={t('vendor')} towerLabel={t('tplTower')} desktopLabel={t('tplDesktop')} />
                    ) : f.type === 'enum' ? (
                      <select id={id} value={String(v)} onChange={(e) => set(e.target.value)} className={INPUT}>
                        {f.values.map((o) => <option key={o} value={o}>{o ? t(`v.${o}` as 'v.other') : f.name === 'face' ? t('fullDepth') : '—'}</option>)}
                      </select>
                    ) : f.type === 'ref' ? (
                      <select id={id} value={String(v)} onChange={(e) => (entity === 'device' && (f.name === 'rackId' || f.name === 'locationId') ? pickPlace(f.name, e.target.value) : set(e.target.value))} className={INPUT} required={f.required}
                        disabled={entity === 'device' && f.name === 'rackId' && refs.length === 0}>
                        <option value="">{entity !== 'device' || f.name !== 'rackId' ? '—' : refs.length === 0 ? t('noRackHere') : t('noRackChosen')}</option>
                        {refs.filter((o) => !(entity === 'location' && f.name === 'parentId' && o.id === record?.id))
                          .map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </select>
                    ) : f.type === 'text' && f.multiline ? (
                      <textarea id={id} value={String(v)} onChange={(e) => set(e.target.value)} rows={4} placeholder={example(f)} className={`${INPUT} resize-y placeholder:text-text-muted`} />
                    ) : (
                      <input id={id} value={String(v)} onChange={(e) => { if (f.name === 'slug') setSlugTouched(true); set(e.target.value) }} placeholder={example(f)} className={`${INPUT} placeholder:text-text-muted ${f.type === 'mac' || f.type === 'slug' || f.type === 'ips' ? 'font-mono' : ''}`}
                        inputMode={f.type === 'int' || f.type === 'float' ? 'decimal' : undefined} required={'required' in f && f.required} />
                    )}
                  </>
                )}
              </div>
            )
  }
  return (
    <Modal onClose={saving ? undefined : onClose} label={`${t(record ? 'edit' : 'add')} ${t(`e.${entity}` as 'e.device')}`}
      className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-surface border border-border rounded-lg p-4 sm:p-5">
      <form onSubmit={submit} className="space-y-4">
        <h2 className="text-text-primary text-base font-medium">{t(record ? 'edit' : 'add')} {t(`e.${entity}` as 'e.device')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{fields.filter((f) => !advanced.has(f.name)).map(renderField)}</div>
        {advanced.size > 0 && (
          // folded until asked for, but a field the browser refuses has to be on the screen to be put right
          <details open={more} onToggle={(e) => setMore(e.currentTarget.open)} onInvalidCapture={() => setMore(true)} className="rounded-md border border-border/60 px-3 py-2">
            <summary className="cursor-pointer text-xs text-text-muted select-none">{t('moreFields')}</summary>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">{fields.filter((f) => advanced.has(f.name)).map(renderField)}</div>
          </details>
        )}
        {error && <div role="alert" className="text-body text-red-400 bg-red-500/10 border border-red-500/30 rounded-sm px-3 py-2">{t('failed', { e: error })}</div>}
        <div className="flex gap-2 justify-end">
          <button type="button" onClick={onClose} disabled={saving} className="px-3 py-1.5 border border-border text-text-muted text-xs rounded-sm hover:text-text-primary transition-colors">{t('cancel')}</button>
          <button type="submit" disabled={saving} className="px-3 py-1.5 bg-accent/10 border border-accent/30 text-accent text-body rounded-sm hover:bg-accent/20 transition-colors disabled:opacity-50">{t('save')}</button>
        </div>
      </form>
    </Modal>
  )
}

/** Template in two steps: the maker, then its model (with the height in U). */
function TemplatePicker({ id, value, onChange, none, vendorLabel, towerLabel, desktopLabel }: { id: string; value: string; onChange: (v: string) => void; none: string; vendorLabel: string; towerLabel: string; desktopLabel: string }) {
  const all = Object.values(TEMPLATES)
  const vendors = Array.from(new Set(all.map((x) => x.vendor))).sort((a, b) => a.localeCompare(b))
  const [vendor, setVendor] = useState(() => TEMPLATES[value]?.vendor ?? '')
  const models = all.filter((x) => x.vendor === vendor).sort((a, b) => a.model.localeCompare(b.model))
  return (
    <div className="grid grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] gap-1.5">
      <select aria-label={vendorLabel} value={vendor} onChange={(e) => { setVendor(e.target.value); onChange('') }} className={INPUT}>
        <option value="">{vendorLabel}…</option>
        {vendors.map((v) => <option key={v} value={v}>{v}</option>)}
      </select>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={INPUT} disabled={!vendor}>
        <option value="">{none}</option>
        {models.map((x) => <option key={x.id} value={x.id}>{x.model} · {x.kind === 'tower' ? towerLabel : 'desktop' in x && x.desktop ? desktopLabel : `${x.units}U`}</option>)}
      </select>
      {TEMPLATES[value] && <TemplatePreview id={value} />}
    </div>
  )
}

/** front and rear of the chosen model, so the user sees it is the right one */
function TemplatePreview({ id }: { id: string }) {
  const tpl = TEMPLATES[id]
  if (tpl.kind === 'tower') return <div className="col-span-2 flex flex-col items-center gap-1 pt-1"><TowerFace name={tpl.model} sub="" templateId={id} /></div>
  const h = Math.max(1, tpl.units) * U_PX
  return (
    <div className="col-span-2 space-y-1 pt-1">
      <div style={{ height: h }}><DeviceFace templateId={id} side="front" name={tpl.model} sub={tpl.vendor} /></div>
      <div style={{ height: h }}><DeviceFace templateId={id} side="rear" name={tpl.model} sub={tpl.vendor} /></div>
    </div>
  )
}
