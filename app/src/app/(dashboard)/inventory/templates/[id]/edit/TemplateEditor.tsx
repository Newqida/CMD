'use client'
// The template editor: the panel of a model drawn element by element over its reference picture. Drag an element
// to move it, drag its corner to resize, arrows nudge it (Shift — further). Admins save the layout into the site's
// data/templates; everyone else can look and copy the JSON.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ArrowLeft, Copy, Plus, RotateCcw, Save, Trash2, Wand2 } from 'lucide-react'
import { TEMPLATES } from '@/lib/devices'
import { autoLayout, faceLayout } from '@/lib/face/auto'
import { ELEMENT_TYPES, type ElementType, type FaceElement, type FaceLayout } from '@/lib/face/types'
import Face from '@/components/hw/Face'
import { CHASSIS } from '@/components/infrastructure/HardwareRackParts'
import { useInventory } from '@/hooks/useInventory'

const BTN = 'inline-flex items-center gap-1.5 rounded-sm border border-border px-2.5 py-1 text-xs text-text-muted hover:text-text-primary hover:border-accent/50 disabled:opacity-40'
const INPUT = 'w-full rounded-sm border border-border bg-surface px-1.5 py-0.5 text-xs text-text-primary'
const SNAP = 0.25
const snap = (v: number) => Math.round(v / SNAP) * SNAP
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

type Side = 'front' | 'rear'
interface Drag { i: number; mode: 'move' | 'size'; px: number; py: number; start: FaceElement }

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-0.5 text-[11px] text-text-muted">{label}{children}</label>
}

export default function TemplateEditor({ id, canSave }: { id: string; canSave: boolean }) {
  const t = useTranslations('templates')
  const inv = useInventory()
  const tpl = useMemo(() => TEMPLATES[id], [id, inv]) // eslint-disable-line react-hooks/exhaustive-deps -- re-read once the site templates arrive
  const [layout, setLayout] = useState<FaceLayout | null>(null)
  const [side, setSide] = useState<Side>('rear')
  const [sel, setSel] = useState<number | null>(null)
  const [refShown, setRefShown] = useState(true)
  const [opacity, setOpacity] = useState(0.45)
  const [refOk, setRefOk] = useState(true)
  const [refAspect, setRefAspect] = useState<number | null>(null)   // a tower takes the proportions of its reference picture
  const [msg, setMsg] = useState('')
  const [dirty, setDirty] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)

  // until the first edit the template's own layout (or the standard one) is shown
  const initial = useMemo(() => (tpl ? faceLayout(tpl) ?? { front: [], rear: [] } : null), [tpl])
  const shown = layout ?? initial
  const switchSide = (s: Side) => { setSide(s); setRefOk(true); setSel(null) }

  const els = shown?.[side] ?? []
  const update = (fn: (list: FaceElement[]) => FaceElement[]) => {
    setLayout((l) => { const base = l ?? structuredClone(initial ?? { front: [], rear: [] }); return { ...base, [side]: fn(base[side]) } })
    setDirty(true)
  }
  const patch = (i: number, p: Partial<FaceElement>) => update((list) => list.map((e, k) => (k === i ? { ...e, ...p } : e)))

  // pointer drag: move the element, or resize it from the corner handle
  const onDown = (e: RPointerEvent, i: number, mode: Drag['mode']) => {
    e.stopPropagation(); e.preventDefault()
    setSel(i)
    drag.current = { i, mode, px: e.clientX, py: e.clientY, start: { ...els[i] } }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onMove = (e: RPointerEvent) => {
    const d = drag.current, box = canvas.current?.getBoundingClientRect()
    if (!d || !box) return
    const dx = ((e.clientX - d.px) / box.width) * 100, dy = ((e.clientY - d.py) / box.height) * 100
    const s = d.start
    if (d.mode === 'move') patch(d.i, { x: snap(clamp(s.x + dx, -1, 101 - s.w)), y: snap(clamp(s.y + dy, -1, 101 - s.h)) })
    else patch(d.i, { w: snap(clamp(s.w + dx, 0.5, 101 - s.x)), h: snap(clamp(s.h + dy, 2, 101 - s.y)) })
  }
  const onUp = () => { drag.current = null }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (sel === null || (e.target as HTMLElement)?.closest('input,select,textarea')) return
      const step = e.shiftKey ? 1 : 0.25
      const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      if (mv[e.key]) { e.preventDefault(); const el = els[sel]; patch(sel, { x: snap(el.x + mv[e.key][0]), y: snap(el.y + mv[e.key][1]) }) }
      if (e.key === 'Delete') { update((l) => l.filter((_, k) => k !== sel)); setSel(null) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  if (!tpl) return <p className="text-sm text-text-muted">{t('notFound', { id })}</p>
  const tower = tpl.kind === 'tower'
  const towerAspect = (side === 'rear' ? shown?.aspectRear : undefined) ?? shown?.aspect ?? refAspect ?? 0.48
  // a tower has no rack units: pick the number that gives its panel the right proportions
  const units = tower ? 482.6 / 44.45 / towerAspect : Math.max(1, tpl.units)
  const cur = sel !== null ? els[sel] : null

  const save = async () => {
    setMsg('')
    const r = await fetch(`/api/templates/${id}/layout`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layout: tower ? { ...shown, aspect: shown?.aspect ?? refAspect ?? 0.48 } : shown }) })
    const j = await r.json().catch(() => ({}))
    if (r.ok) { setDirty(false); setMsg(t('saved')) } else setMsg(t('saveFailed', { error: j.error ?? r.status }))
  }
  const reset = async () => {
    if (!confirm(t('resetConfirm'))) return
    const r = await fetch(`/api/templates/${id}/layout`, { method: 'DELETE' })
    if (r.ok || r.status === 404) { setLayout(structuredClone(autoLayout(tpl) ?? { front: [], rear: [] })); setDirty(false); setMsg(t('resetDone')) }
    else { const j = await r.json().catch(() => ({})); setMsg(t('saveFailed', { error: j.error ?? r.status })) }
  }
  const add = (type: ElementType) => {
    update((l) => [...l, { type, x: 40, y: 30, w: type === 'bays' ? 30 : 8, h: 40, ...(type === 'nic' || type === 'usb' || type === 'sfp' || type === 'bays' ? { count: 2 } : {}) }])
    setSel(els.length)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/inventory/templates#${id}`} className={BTN}><ArrowLeft size={14} /> {t('open')}</Link>
        <span className="text-sm text-text-primary">{tpl.vendor} {tpl.model}</span>
        <span className="text-xs text-text-muted font-mono">{tpl.kind} · {units}U</span>
        <div role="tablist" className="ml-auto flex gap-1">
          {(['front', 'rear'] as Side[]).map((s) => (
            <button key={s} role="tab" aria-selected={side === s} onClick={() => switchSide(s)} className={`${BTN} ${side === s ? 'text-accent border-accent/40' : ''}`}>{t(s)}</button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
        <label className="flex items-center gap-1"><input type="checkbox" checked={refShown} onChange={(e) => setRefShown(e.target.checked)} />{t('showRefs')}</label>
        <label className="flex items-center gap-1">{t('opacity')}<input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /></label>
        {!refOk && <span>{t('noRef')}</span>}
        <span className="ml-auto">{t('editorKeys')}</span>
      </div>

      <div
        ref={canvas}
        className={`relative select-none ${CHASSIS} ${tower ? '' : 'w-full max-w-[1200px]'}`}
        style={tower ? { height: 600, width: Math.round(600 * towerAspect) } : { aspectRatio: `482.6 / ${44.45 * units}` }}
        onPointerMove={onMove} onPointerUp={onUp} onPointerDown={() => setSel(null)}
      >
        <Face elements={els} units={units} />
        {refShown && refOk && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/templates/ref?id=${encodeURIComponent(id)}&side=${side}`} alt="" onError={() => setRefOk(false)} onLoad={(e) => { if (tower && side === 'front' && !refAspect) { const im = e.currentTarget; setRefAspect(+(im.naturalWidth / im.naturalHeight).toFixed(3)) } }}
            className="absolute inset-0 w-full h-full object-fill pointer-events-none" style={{ opacity }} />
        )}
        {els.map((e, i) => (
          <div key={i} onPointerDown={(ev) => onDown(ev, i, 'move')}
            className={`absolute cursor-move border ${sel === i ? 'border-accent bg-accent/10' : 'border-dashed border-white/25 hover:border-accent/60'}`}
            style={{ left: `${e.x}%`, top: `${e.y}%`, width: `${e.w}%`, height: `${e.h}%` }}>
            <span className="absolute -top-3.5 left-0 text-[9px] font-mono text-accent/90 whitespace-nowrap pointer-events-none">{e.type}{e.label ? ` · ${e.label}` : ''}</span>
            {sel === i && <span onPointerDown={(ev) => onDown(ev, i, 'size')} className="absolute -right-1 -bottom-1 h-2.5 w-2.5 bg-accent cursor-nwse-resize" />}
          </div>
        ))}
      </div>

      <div className="grid gap-3 md:grid-cols-[1fr_280px]">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-text-muted mr-1"><Plus size={12} className="inline" /> {t('addElement')}</span>
            {ELEMENT_TYPES.map((ty) => <button key={ty} onClick={() => add(ty)} className={BTN}>{ty}</button>)}
          </div>
          <div className="flex flex-wrap gap-2">
            {canSave && <button onClick={save} disabled={!dirty} className={`${BTN} text-accent border-accent/40`}><Save size={14} /> {t('save')}</button>}
            <button onClick={() => { setLayout(structuredClone(autoLayout(tpl) ?? { front: [], rear: [] })); setDirty(true) }} className={BTN}><Wand2 size={14} /> {t('autoLayout')}</button>
            {canSave && <button onClick={reset} className={BTN}><RotateCcw size={14} /> {t('reset')}</button>}
            <button onClick={() => navigator.clipboard?.writeText(JSON.stringify(shown, null, 2))} className={BTN}><Copy size={14} /> {t('copyJson')}</button>
            {!canSave && <span className="text-xs text-text-muted self-center">{t('adminOnly')}</span>}
            {msg && <span role="status" className="text-xs text-text-muted self-center">{msg}</span>}
          </div>
        </div>

        {cur && sel !== null && (
          <div className="rounded-md border border-border bg-surface p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-primary">{t('element')}</span>
              <button onClick={() => { update((l) => l.filter((_, k) => k !== sel)); setSel(null) }} className={BTN} aria-label={t('remove')}><Trash2 size={13} /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label={t('type')}>
                <select value={cur.type} onChange={(e) => patch(sel, { type: e.target.value as ElementType })} className={INPUT}>
                  {ELEMENT_TYPES.map((ty) => <option key={ty} value={ty}>{ty}</option>)}
                </select>
              </Field>
              <Field label={t('label')}><input value={cur.label ?? ''} onChange={(e) => patch(sel, { label: e.target.value || undefined })} className={INPUT} /></Field>
              {(['x', 'y', 'w', 'h'] as const).map((k) => (
                <Field key={k} label={`${k}, %`}><input type="number" step={0.25} value={cur[k]} onChange={(e) => patch(sel, { [k]: +e.target.value })} className={INPUT} /></Field>
              ))}
              {(['count', 'first', 'cols', 'rows'] as const).map((k) => (
                <Field key={k} label={t(k)}><input type="number" min={0} value={cur[k] ?? ''} onChange={(e) => patch(sel, { [k]: e.target.value === '' ? undefined : Math.max(0, Math.round(+e.target.value)) })} className={INPUT} /></Field>
              ))}
              {cur.type === 'bays' && (
                <Field label={t('orientation')}>
                  <select value={cur.orientation ?? 'horizontal'} onChange={(e) => patch(sel, { orientation: e.target.value as 'horizontal' | 'vertical' })} className={INPUT}>
                    <option value="horizontal">{t('horizontal')}</option><option value="vertical">{t('vertical')}</option>
                  </select>
                </Field>
              )}
              {cur.type === 'panel' && <label className="flex items-center gap-1 text-[11px] text-text-muted"><input type="checkbox" checked={!!cur.lcd} onChange={(e) => patch(sel, { lcd: e.target.checked || undefined })} />LCD</label>}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
