'use client'
// The template editor: the panel of a model drawn element by element over its reference picture. Drag an element
// to move it, drag its corner to resize, arrows nudge it (Shift — further). Shift+click adds a part to the selection,
// dragging over the empty panel selects everything in the box; what is selected moves, is copied and is deleted
// together. The dark plates under the ports become parts of their own on request. The right-hand column holds the parts
// you can drop on the panel and the properties of the chosen one; the readout under the panel gives its size and
// the distance to the chassis edges in millimetres, and to whatever element you point at.
// Admins save the layout into the site's data/templates; everyone else can look and copy the JSON.
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { AlignCenterHorizontal, AlignVerticalJustifyCenter, ArrowLeft, Copy, Frame as FrameIcon, RotateCcw, Save, Scissors, Trash2, Undo2, Wand2 } from 'lucide-react'
import { TEMPLATES } from '@/lib/devices'
import { autoLayout, faceAspect, faceLayout, frameOf } from '@/lib/face/auto'
import { canExplode, explode } from '@/lib/face/explode'
import { heightForAspect, partAspect } from '@/lib/face/aspect'
import { ELEMENT_TYPES, type ElementType, type FaceElement, type FaceLayout } from '@/lib/face/types'
import Face from '@/components/hw/Face'
import RackPanel, { frameAspect } from '@/components/hw/RackPanel'
import { CHASSIS } from '@/components/infrastructure/HardwareRackParts'
import { refreshInventory, useInventory } from '@/hooks/useInventory'

const BTN = 'inline-flex items-center gap-1.5 rounded-sm border border-border px-2.5 py-1 text-xs text-text-muted hover:text-text-primary hover:border-accent/50 disabled:opacity-40'
const INPUT = 'w-full rounded-sm border border-border bg-surface px-1.5 py-0.5 text-xs text-text-primary'
const NUM = 'w-16 rounded-sm border border-border bg-surface px-1 py-0.5 text-xs text-text-primary'
const SNAP = 0.25
const snap = (v: number) => Math.round(v / SNAP) * SNAP
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const mm = (v: number) => (Math.round(v * 10) / 10).toFixed(1)

/** a device that is not rack-mounted is drawn in its own shape: the canvas takes the proportions of its face */
const ASPECT_TALL = 1.2
type Side = 'front' | 'rear'
interface Drag { i: number; mode: 'move' | 'size'; px: number; py: number; start: FaceElement; group: Map<number, FaceElement>; units: number }
interface Lasso { x0: number; y0: number; x1: number; y1: number; add: number[] }

/** the parts of a panel, grouped the way they sit on real hardware */
const GROUPS: { title: string; types: ElementType[] }[] = [
  { title: 'network', types: ['nic', 'sfp', 'bmc', 'mgmt', 'console'] },
  { title: 'service', types: ['usb', 'vga', 'serial', 'ps2', 'esata'] },
  { title: 'storage', types: ['bays', 'sas', 'scsi', 'io', 'display', 'slot'] },
  { title: 'power', types: ['psu', 'power', 'fan', 'switch'] },
  { title: 'panel', types: ['panel', 'optical', 'button', 'leds', 'plate', 'tile', 'frame', 'label', 'vent', 'antenna'] },
]

/** what a thumbnail needs so the part is recognisable in the palette */
const PREVIEW: Partial<Record<ElementType, Partial<FaceElement>>> = {
  nic: { count: 2 }, sfp: { count: 2 }, usb: { count: 2 }, bays: { count: 2, cols: 2, rows: 1 },
  io: { names: ['P1', 'P2'] }, sas: { count: 2 }, scsi: { count: 1 }, psu: { label: 'PSU 1' },
  fan: { label: 'Fan' }, panel: { lcd: true }, slot: { label: 'PCIe' }, label: { label: 'Aa' },
  plate: { label: 'Vendor', names: ['Model'] }, ps2: { count: 2 }, esata: { count: 1 }, leds: { count: 3 },
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="flex flex-col gap-0.5 text-[11px] text-text-muted">{label}{children}</label>
}

export default function TemplateEditor({ id, canSave }: { id: string; canSave: boolean }) {
  const t = useTranslations('templates')
  const inv = useInventory()
  const tpl = useMemo(() => TEMPLATES[id], [id, inv]) // eslint-disable-line react-hooks/exhaustive-deps -- re-read once the site templates arrive
  const [layout, setLayout] = useState<FaceLayout | null>(null)
  const [side, setSide] = useState<Side>('rear')
  const [picked, setPicked] = useState<number[]>([])
  /** the one part whose properties are shown; with several chosen they are moved, not edited one by one */
  const sel = picked.length === 1 ? picked[0] : null
  const setSel = (i: number | null) => setPicked(i === null ? [] : [i])
  const [lasso, setLasso] = useState<Lasso | null>(null)
  const [over, setOver] = useState<number | null>(null)
  const [refShown, setRefShown] = useState(true)
  const [opacity, setOpacity] = useState(0.45)
  const [refOk, setRefOk] = useState(true)
  const [refAspect, setRefAspect] = useState<number | null>(null)   // a standalone box can take the proportions of its reference picture
  const [extraU, setExtraU] = useState<number | null>(null)         // a rack device made taller or shorter in the editor
  const [msg, setMsg] = useState('')
  const [dirty, setDirty] = useState(false)
  const canvas = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const clip = useRef<FaceElement[]>([])
  const history = useRef<FaceLayout[]>([])   // Ctrl+Z walks back through these
  const pushed = useRef(false)               // one step per drag, not one per pointer move

  // until the first edit the template's own layout (or the standard one) is shown
  const initial = useMemo(() => (tpl ? faceLayout(tpl) ?? { front: [], rear: [] } : null), [tpl])
  const shown = layout ?? initial
  const switchSide = (s: Side) => { setSide(s); setRefOk(true); setSel(null) }

  const els = useMemo(() => shown?.[side] ?? [], [shown, side])
  /** change the layout, remembering the state before it; a drag counts as one step, however many moves it takes */
  const edit = (fn: (l: FaceLayout) => FaceLayout) => {
    const base = layout ?? structuredClone(initial ?? { front: [], rear: [] })
    if (!drag.current || !pushed.current) {
      history.current = [...history.current.slice(-49), structuredClone(base)]
      pushed.current = true
    }
    setLayout(fn(base))
    setDirty(true)
  }
  const update = (fn: (list: FaceElement[]) => FaceElement[]) => edit((base) => ({ ...base, [side]: fn(base[side]) }))
  /** the proportions of a standalone box: the front side sets them for the whole device, the rear only for itself */
  const setAspect = (v: number) => {
    const a = +clamp(v, 0.2, 20).toFixed(3)
    edit((base) => ({ ...base, ...(side === 'rear' ? { aspectRear: a } : { aspect: a }) }))
  }
  /** the real width of the face in millimetres, so the readout can measure its parts */
  const setWidthMm = (v: number | undefined) => {
    const w = v === undefined || !Number.isFinite(v) || v <= 0 ? undefined : +clamp(v, 20, 1200).toFixed(1)
    edit((base) => { const next = { ...base }; if (w === undefined) delete next.widthMm; else next.widthMm = w; return next })
  }
  const undo = () => {
    const prev = history.current.pop()
    if (!prev) return
    setLayout(prev); setSel(null); setDirty(true); setMsg('')
  }
  const patch = (i: number, p: Partial<FaceElement>) => update((list) => list.map((e, k) => (k === i ? { ...e, ...p } : e)))

  // pointer drag: move the element, or resize it from the corner handle. Both handlers run after the render, so
  // they may read `units` (the panel's height in rack units), which is only worked out further down.
  const onDown = (e: RPointerEvent, i: number, mode: Drag['mode']) => {
    e.stopPropagation(); e.preventDefault()
    if (e.shiftKey && mode === 'move') { setPicked((l) => (l.includes(i) ? l.filter((x) => x !== i) : [...l, i])); return }
    const group = mode === 'move' && picked.includes(i) ? picked : [i]
    setPicked(group)
    drag.current = { i, mode, px: e.clientX, py: e.clientY, start: { ...els[i] }, group: new Map(group.map((k) => [k, { ...els[k] }])), units }
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
  }
  const at = (e: RPointerEvent) => {
    const box = canvas.current?.getBoundingClientRect()
    return box ? { x: ((e.clientX - box.left) / box.width) * 100, y: ((e.clientY - box.top) / box.height) * 100 } : null
  }
  const onLasso = (e: RPointerEvent) => {
    const p = at(e)
    if (!p) return
    setLasso({ x0: p.x, y0: p.y, x1: p.x, y1: p.y, add: e.shiftKey ? picked : [] })
    if (!e.shiftKey) setPicked([])
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  /** a step of the whole selection, stopped by the first part that reaches the edge of the panel */
  const shifted = (group: Map<number, FaceElement>, dx: number, dy: number) => {
    const all = [...group.values()]
    const mx = snap(clamp(dx, Math.max(...all.map((g) => -1 - g.x)), Math.min(...all.map((g) => 101 - g.w - g.x))))
    const my = snap(clamp(dy, Math.max(...all.map((g) => -1 - g.y)), Math.min(...all.map((g) => 101 - g.h - g.y))))
    update((list) => list.map((el, k) => { const g = group.get(k); return g ? { ...el, x: +(g.x + mx).toFixed(2), y: +(g.y + my).toFixed(2) } : el }))
  }
  const chosen = () => new Map(picked.map((k) => [k, els[k]] as const).filter(([, el]) => el))
  const onMove = (e: RPointerEvent) => {
    if (lasso) {
      const p = at(e)
      if (!p) return
      const l = { ...lasso, x1: p.x, y1: p.y }
      setLasso(l)
      const [a, b, c, d2] = [Math.min(l.x0, l.x1), Math.min(l.y0, l.y1), Math.max(l.x0, l.x1), Math.max(l.y0, l.y1)]
      // a plate is taken only when the box holds all of it: it lies under the ports a person is after
      const hit = els.flatMap((el, k) => (el.type === 'frame' || el.type === 'tile'
        ? el.x >= a && el.y >= b && el.x + el.w <= c && el.y + el.h <= d2
        : el.x < c && el.x + el.w > a && el.y < d2 && el.y + el.h > b) ? [k] : [])
      setPicked([...new Set([...l.add, ...hit])])
      return
    }
    const d = drag.current, box = canvas.current?.getBoundingClientRect()
    if (!d || !box) return
    const dx = ((e.clientX - d.px) / box.width) * 100, dy = ((e.clientY - d.py) / box.height) * 100
    const s = d.start
    if (d.mode === 'move') { shifted(d.group, dx, dy); return }
    if (e.shiftKey) {
      // Shift — stretch the box freely, for the parts drawn to whatever room they are given (a plate, a grille)
      patch(d.i, { w: snap(clamp(s.w + dx, 0.5, 101 - s.x)), h: snap(clamp(s.h + dy, 0.5, 101 - s.y)) })
      return
    }
    // dragging the corner makes the element itself bigger: it keeps its shape, so no empty room is left in the box.
    // A connector has a shape of its own (an RJ-45 is 14 × 12 mm whatever the panel); anything else keeps the
    // proportions its box has now.
    const k = Math.max((s.w + dx) / s.w, (s.h + dy) / s.h)
    const w = clamp(s.w * k, 0.5, 101 - s.x)
    const nat = partAspect(s)
    const h = nat ? heightForAspect(w, nat, d.units) : s.h * k
    patch(d.i, { w: snap(w), h: snap(clamp(h, 0.5, 101 - s.y)) })
  }
  const onUp = () => { drag.current = null; pushed.current = false; setLasso(null) }
  const remove = () => { const gone = new Set(picked); update((l) => l.filter((_, k) => !gone.has(k))); setPicked([]) }
  /** copies of parts, a little aside, chosen at once so they can be dragged where they belong */
  const put = (parts: FaceElement[]) => {
    update((l) => [...l, ...parts.map((c) => ({ ...c, x: snap(c.x + 2), y: snap(c.y + 2) }))])
    setPicked(parts.map((_, k) => els.length + k))
  }
  /** the whole selection to the middle of the panel, top to bottom */
  const toMiddle = () => {
    const all = [...chosen().values()]
    if (!all.length) return
    const top = Math.min(...all.map((g) => g.y)), bottom = Math.max(...all.map((g) => g.y + g.h))
    const d = (100 - top - bottom) / 2
    update((l) => l.map((el, k) => (picked.includes(k) ? { ...el, y: +(el.y + d).toFixed(2) } : el)))
  }
  /** the centres of the chosen parts on one line, the line of the first one */
  const toLine = () => {
    const first = els[picked[0]]
    if (first) update((l) => l.map((el, k) => (picked.includes(k) ? { ...el, y: +(first.y + first.h / 2 - el.h / 2).toFixed(2) } : el)))
  }
  /** the plates the drawing lays by itself, as they stand now, turned into parts that can be moved, sized and faded */
  const takeFrames = () => {
    const found = [...(canvas.current?.parentElement?.querySelectorAll<HTMLElement>('[data-plate]') ?? [])]
      .map((p): FaceElement => ({ type: 'frame', x: +parseFloat(p.style.left).toFixed(2), y: +parseFloat(p.style.top).toFixed(2), w: +parseFloat(p.style.width).toFixed(2), h: +parseFloat(p.style.height).toFixed(2) }))
    // nothing drawn by itself here: one is laid under what is selected
    const under = picked.map((k) => els[k]).filter(Boolean)
    if (!found.length && !under.length) { setMsg(t('noFrames')); return }
    const x = Math.max(0, Math.min(...under.map((e) => e.x)) - 1), y = Math.max(0, Math.min(...under.map((e) => e.y)) - 6)
    const frames = found.length ? found : [{ type: 'frame' as const, x: +x.toFixed(2), y: +y.toFixed(2),
      w: +(Math.min(100, Math.max(...under.map((e) => e.x + e.w)) + 1) - x).toFixed(2), h: +(Math.min(100, Math.max(...under.map((e) => e.y + e.h)) + 6) - y).toFixed(2) }]
    update((l) => [...frames, ...l])   // first in the list — under everything else
    setPicked(frames.map((_, k) => k))
  }

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,select,textarea')) return
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); return }
      const paste = e.ctrlKey || e.metaKey
      if (paste && e.key.toLowerCase() === 'v' && clip.current.length) { e.preventDefault(); put(clip.current); return }
      if (paste && e.key.toLowerCase() === 'a') { e.preventDefault(); setPicked(els.map((_, k) => k)); return }
      if (e.key === 'Escape') { setPicked([]); return }
      if (!picked.length) return
      const step = e.shiftKey ? 1 : 0.25
      const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
      if (mv[e.key]) { e.preventDefault(); shifted(chosen(), ...mv[e.key]) }
      if (e.key === 'Delete') remove()
      const ctrl = e.ctrlKey || e.metaKey
      if (ctrl && e.key.toLowerCase() === 'c') { clip.current = [...chosen().values()].map((c) => ({ ...c })); setMsg(t('copied')) }
      if (ctrl && e.key.toLowerCase() === 'd') { e.preventDefault(); put([...chosen().values()]) }
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  if (!tpl) return <p className="text-sm text-text-muted">{t('notFound', { id })}</p>
  // the real size of the panel being edited: a rack device by its units, anything else by its own millimetres
  const own = faceAspect(tpl, side)
  const standalone = own !== null
  const aspect = standalone ? (side === 'rear' ? shown?.aspectRear : undefined) ?? shown?.aspect ?? refAspect ?? own : null
  const frame = frameOf({ ...tpl, units: extraU ?? tpl.units, layout: { ...(shown ?? { front: [], rear: [] }), ...(standalone && !shown?.aspect ? { aspect: aspect as number } : {}) } } as typeof tpl, side)
  const units = frame.units
  const faceMm = standalone ? shown?.widthMm ?? null : frame.panelMm
  const panelH = faceMm === null ? null : frame.heightMm
  const cur = sel !== null ? els[sel] : null

  // the chosen element in millimetres, with the room left to each edge of the chassis — only when the real width is known
  const measure = cur && faceMm !== null && panelH !== null && {
    w: (cur.w / 100) * faceMm, h: (cur.h / 100) * panelH,
    left: (cur.x / 100) * faceMm, right: ((100 - cur.x - cur.w) / 100) * faceMm,
    top: (cur.y / 100) * panelH, bottom: ((100 - cur.y - cur.h) / 100) * panelH,
  }
  // the gap to the element the pointer is over: positive — a space between them, negative — they overlap
  const gap = cur && faceMm !== null && panelH !== null && over !== null && over !== sel && els[over] && (() => {
    const o = els[over]
    const dx = Math.max(o.x - (cur.x + cur.w), cur.x - (o.x + o.w)) / 100 * faceMm
    const dy = Math.max(o.y - (cur.y + cur.h), cur.y - (o.y + o.h)) / 100 * panelH
    return { to: o, dx, dy }
  })()

  const save = async () => {
    setMsg('')
    const body = {
      layout: standalone ? { ...shown, aspect: shown?.aspect ?? refAspect ?? (own as number) } : shown,
      ...(!standalone && extraU && extraU !== Math.max(1, tpl.units) ? { units: extraU } : {}),
    }
    const r = await fetch(`/api/templates/${id}/layout`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({}))
    if (r.ok) { await refreshInventory(); setDirty(false); setMsg(t('saved')) } else setMsg(t('saveFailed', { error: j.error ?? r.status }))
  }
  const reset = async () => {
    if (!confirm(t('resetConfirm'))) return
    const r = await fetch(`/api/templates/${id}/layout`, { method: 'DELETE' })
    if (r.ok || r.status === 404) { await refreshInventory(); setLayout(structuredClone(autoLayout(tpl) ?? { front: [], rear: [] })); setDirty(false); setExtraU(null); setMsg(t('resetDone')) }
    else { const j = await r.json().catch(() => ({})); setMsg(t('saveFailed', { error: j.error ?? r.status })) }
  }
  const add = (type: ElementType) => {
    update((l) => [...l, { type, x: 40, y: 30, w: type === 'bays' ? 30 : 5, h: type === 'bays' ? 40 : 28, ...(type === 'nic' || type === 'usb' || type === 'sfp' || type === 'bays' || type === 'ps2' || type === 'esata' ? { count: 1 } : {}) }])
    setSel(els.length)
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/inventory/templates#${id}`} className={BTN}><ArrowLeft size={14} /> {t('open')}</Link>
        <span className="text-sm text-text-primary">{tpl.vendor} {tpl.model}</span>
        <span className="text-xs text-text-muted font-mono">{tpl.kind}{standalone ? ` · ${t('ownShape')}` : ` · ${Math.round(units * 100) / 100}U`}</span>
        <div role="tablist" className="ml-auto flex gap-1">
          {(['front', 'rear'] as Side[]).map((s) => (
            <button key={s} role="tab" aria-selected={side === s} onClick={() => switchSide(s)} className={`${BTN} ${side === s ? '!text-accent !border-accent/40 bg-accent/10' : ''}`}>{t(s)}</button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-xs text-text-muted">
        <label className="flex items-center gap-1"><input type="checkbox" checked={refShown} onChange={(e) => setRefShown(e.target.checked)} />{t('showRefs')}</label>
        <label className="flex items-center gap-1">{t('opacity')}<input type="range" min={0} max={1} step={0.05} value={opacity} onChange={(e) => setOpacity(+e.target.value)} /></label>
        {standalone ? (
          <>
            <label className="flex items-center gap-1">{t('aspect')}
              <input type="number" min={0.2} max={20} step={0.05} value={aspect as number} onChange={(e) => setAspect(+e.target.value)} className={NUM} />
            </label>
            <label className="flex items-center gap-1">{t('widthMm')}
              <input type="number" min={0} max={1200} step={1} value={shown?.widthMm ?? ''} placeholder="—" onChange={(e) => setWidthMm(e.target.value === '' ? undefined : +e.target.value)} className={NUM} />
            </label>
          </>
        ) : (
          <label className="flex items-center gap-1">{t('units')}
            <input type="number" min={1} max={12} step={0.5} value={extraU ?? Math.max(1, tpl.units)} onChange={(e) => { setExtraU(Math.max(1, +e.target.value)); setDirty(true) }} className={NUM} />
          </label>
        )}
        {frame.kind !== 'own' && (
          <label className="flex items-center gap-1"><input type="checkbox" checked={frame.kind === 'ears'} onChange={(e) => edit((base) => {
            const ears = (['front', 'rear'] as const).filter((x) => (x === side ? e.target.checked : base.ears?.includes(x)))
            const next = { ...base }; if (ears.length) next.ears = ears; else delete next.ears; return next
          })} />{t('withEars')}</label>
        )}
        {!refOk && <span>{t('noRef')}</span>}
      </div>

      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
        <button onClick={toMiddle} disabled={!picked.length} className={BTN}><AlignVerticalJustifyCenter size={14} /> {t('toMiddle')}</button>
        <button onClick={toLine} disabled={picked.length < 2} className={BTN}><AlignCenterHorizontal size={14} /> {t('toLine')}</button>
        {!els.some((e) => e.type === 'frame') && <button onClick={takeFrames} className={BTN}><FrameIcon size={14} /> {t('takeFrames')}</button>}
        <label className="flex items-center gap-1">{t('partOpacity')}
          <input type="range" min={0} max={1} step={0.05} disabled={!picked.length} value={els[picked[0]]?.opacity ?? 1}
            onChange={(e) => { const v = +e.target.value; update((l) => l.map((el, k) => (picked.includes(k) ? { ...el, opacity: v >= 1 ? undefined : v } : el))) }} />
          <span className="w-9 font-mono">{Math.round((els[picked[0]]?.opacity ?? 1) * 100)}%</span>
        </label>
        <span>{picked.length > 1 ? t('pickedN', { n: picked.length }) : t('editorKeys')}</span>
      </div>

      <div className="grid gap-3 lg:grid-cols-[1fr_300px] items-start">
        <div className="space-y-2">
          <RackPanel frame={frame} elements={els} className={`select-none touch-none ${CHASSIS} ${frameAspect(frame) < ASPECT_TALL ? '' : 'w-full max-w-[1200px]'}`}
            style={frameAspect(frame) < ASPECT_TALL ? { height: 700, width: Math.round(700 * frameAspect(frame)) } : { aspectRatio: frameAspect(frame) }}>
          <div ref={canvas} className="absolute inset-0" onPointerMove={onMove} onPointerUp={onUp} onPointerDown={onLasso}>
            {refShown && refOk && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/templates/ref?id=${encodeURIComponent(id)}&side=${side}`} alt="" ref={(im) => { if (im?.complete && !im.naturalWidth) setRefOk(false) /* it failed before the page woke up */ }} onError={() => setRefOk(false)} onLoad={(e) => { if (standalone && side === 'front' && !refAspect && !shown?.aspect) { const im = e.currentTarget; setRefAspect(+(im.naturalWidth / im.naturalHeight).toFixed(3)) } }}
                className="absolute inset-0 w-full h-full object-fill pointer-events-none" style={{ opacity }} />
            )}
            {/* guides from the chosen element to the edges of the chassis */}
            {cur && (
              <div className="absolute inset-0 pointer-events-none" aria-hidden>
                <span className="absolute border-t border-dashed border-accent/50" style={{ left: 0, width: `${cur.x}%`, top: `${cur.y + cur.h / 2}%` }} />
                <span className="absolute border-t border-dashed border-accent/50" style={{ left: `${cur.x + cur.w}%`, right: 0, top: `${cur.y + cur.h / 2}%` }} />
                <span className="absolute border-l border-dashed border-accent/50" style={{ top: 0, height: `${cur.y}%`, left: `${cur.x + cur.w / 2}%` }} />
                <span className="absolute border-l border-dashed border-accent/50" style={{ top: `${cur.y + cur.h}%`, bottom: 0, left: `${cur.x + cur.w / 2}%` }} />
              </div>
            )}
            {els.map((e, i) => (
              <div key={i} onPointerDown={(ev) => onDown(ev, i, 'move')} onPointerEnter={() => setOver(i)} onPointerLeave={() => setOver((o) => (o === i ? null : o))}
                className={`absolute cursor-move border ${picked.includes(i) ? 'border-accent bg-accent/10' : over === i ? 'border-accent/70' : 'border-dashed border-white/25 hover:border-accent/60'}`}
                style={{ left: `${e.x}%`, top: `${e.y}%`, width: `${e.w}%`, height: `${e.h}%` }}>
                <span className="absolute -top-3.5 left-0 text-[9px] font-mono text-accent/90 whitespace-nowrap pointer-events-none">{e.type}{e.label ? ` · ${e.label}` : ''}</span>
                {sel === i && <span onPointerDown={(ev) => onDown(ev, i, 'size')} className="absolute -right-1 -bottom-1 h-2.5 w-2.5 bg-accent cursor-nwse-resize" />}
              </div>
            ))}
            {lasso && <div aria-hidden className="absolute border border-accent bg-accent/10 pointer-events-none" style={{ left: `${Math.min(lasso.x0, lasso.x1)}%`, top: `${Math.min(lasso.y0, lasso.y1)}%`, width: `${Math.abs(lasso.x1 - lasso.x0)}%`, height: `${Math.abs(lasso.y1 - lasso.y0)}%` }} />}
          </div>
          </RackPanel>

          {/* the readout: the chosen element in millimetres, the room to each edge and the gap to what you point at */}
          <div className="rounded-md border border-border bg-surface px-2.5 py-2 text-[11px] font-mono text-text-muted min-h-[2.6rem]">
            {cur ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="text-text-primary">{cur.type}{cur.label ? ` · ${cur.label}` : ''}</span>
                <span>x {cur.x}% · y {cur.y}% · {cur.w} × {cur.h} %</span>
                {measure ? <>
                  <span>{t('measure')}: {mm(measure.w)} × {mm(measure.h)} {t('mm')}</span>
                  <span>{t('toBorders')}: ← {mm(measure.left)} · → {mm(measure.right)} · ↑ {mm(measure.top)} · ↓ {mm(measure.bottom)} {t('mm')}</span>
                </> : <span className="opacity-60">{t('widthUnknown')}</span>}
                {gap ? (
                  <span className={gap.dx < 0 && gap.dy < 0 ? 'text-red-400' : 'text-accent'}>
                    {t('gapTo')} {gap.to.type}{gap.to.label ? ` · ${gap.to.label}` : ''}: x {mm(gap.dx)} · y {mm(gap.dy)} {t('mm')}
                  </span>
                ) : <span className="opacity-60">{t('gapHint')}</span>}
              </div>
            ) : <span>{t('selectHint')}</span>}
          </div>

          <div className="flex flex-wrap gap-2">
            {canSave && <button onClick={save} disabled={!dirty} className={`${BTN} text-accent border-accent/40`}><Save size={14} /> {t('save')}</button>}
            <button onClick={undo} className={BTN}><Undo2 size={14} /> {t('undo')}</button>
            <button onClick={() => { setLayout(structuredClone(autoLayout(tpl) ?? { front: [], rear: [] })); setDirty(true) }} className={BTN}><Wand2 size={14} /> {t('autoLayout')}</button>
            {canSave && <button onClick={reset} className={BTN}><RotateCcw size={14} /> {t('reset')}</button>}
            <button onClick={() => navigator.clipboard?.writeText(JSON.stringify(shown, null, 2))} className={BTN}><Copy size={14} /> {t('copyJson')}</button>
            {!canSave && <span className="text-xs text-text-muted self-center">{t('adminOnly')}</span>}
            {msg && <span role="status" className="text-xs text-text-muted self-center">{msg}</span>}
          </div>
        </div>

        <div className="space-y-3">
          <div className="rounded-md border border-border bg-surface p-2.5">
            <div className="text-xs text-text-primary mb-1.5">{t('palette')}</div>
            <div className="space-y-1.5">
              {GROUPS.map((g) => (
                <div key={g.title} className="grid grid-cols-4 gap-1">
                  {g.types.filter((ty) => ELEMENT_TYPES.includes(ty)).map((ty) => (
                    <button key={ty} onClick={() => add(ty)} title={ty}
                      className="rounded-sm border border-border p-1 hover:border-accent/60 flex flex-col items-center gap-0.5">
                      {/* a thumbnail drawn by the real renderer, so the button shows what it will put on the panel */}
                      <span className="block w-full h-6 relative overflow-hidden rounded-[2px] bg-hw-deep">
                        <Face elements={[{ ...PREVIEW[ty] ?? {}, type: ty, x: 8, y: 14, w: 84, h: 72 }]} units={0.42} />
                      </span>
                      <span className="text-[9px] font-mono text-text-muted leading-none">{ty}</span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-md border border-border bg-surface p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-text-primary">{t('props')}</span>
              <span className="flex gap-1">
                {cur && canExplode(cur) && (
                  <button onClick={() => { const parts = explode(cur, units); if (!parts) return; update((l) => [...l.slice(0, sel as number), ...parts, ...l.slice((sel as number) + 1)]); setSel(sel) }}
                    className={BTN} title={t('explodeHint')}><Scissors size={13} /> {t('explode')}</button>
                )}
                {picked.length > 0 && <button onClick={remove} className={BTN} aria-label={t('remove')}><Trash2 size={13} /></button>}
              </span>
            </div>
            {cur && sel !== null ? (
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
                <Field label={t('variant')}><input value={cur.variant ?? ''} placeholder="a90 · hd · 8088 · micro" onChange={(e) => patch(sel, { variant: e.target.value || undefined })} className={INPUT} /></Field>
                <Field label={t('sideOf')}>
                  <select value={cur.side ?? ''} onChange={(e) => patch(sel, { side: (e.target.value || undefined) as 'left' | 'right' | undefined })} className={INPUT}>
                    <option value="">—</option><option value="left">{t('left')}</option><option value="right">{t('right')}</option>
                  </select>
                </Field>
                <label className="col-span-2 flex flex-col gap-0.5 text-[11px] text-text-muted">{t('title')}
                  <input value={cur.title ?? ''} onChange={(e) => patch(sel, { title: e.target.value || undefined })} className={INPUT} />
                </label>
                <label className="col-span-2 flex flex-col gap-0.5 text-[11px] text-text-muted">{t('picture')}
                  <span className="flex items-center gap-1.5">
                    <input type="file" accept="image/png" onChange={async (ev) => {
                      const f = ev.target.files?.[0]; ev.target.value = ''
                      if (!f) return
                      const fd = new FormData(); fd.append('file', f)
                      const r = await fetch('/api/templates/img', { method: 'POST', body: fd })
                      const j = await r.json().catch(() => ({}))
                      if (r.ok && j.id) patch(sel, { image: j.id }); else setMsg(t('saveFailed', { error: j.error ?? r.status }))
                    }} className="text-[11px] text-text-muted file:mr-2 file:rounded-sm file:border file:border-border file:bg-surface file:px-1.5 file:py-0.5 file:text-[11px] file:text-text-muted" />
                    {cur.image && <button onClick={() => patch(sel, { image: undefined })} className={BTN}>{t('remove')}</button>}
                  </span>
                </label>
                <Field label={t('rotate')}>
                  <input type="number" step={15} min={-360} max={360} value={cur.rotate ?? 0} onChange={(e) => patch(sel, { rotate: +e.target.value || undefined })} className={INPUT} />
                </Field>
                <Field label={t('capSide')}>
                  <select value={cur.cap ?? 'top'} onChange={(e) => patch(sel, { cap: e.target.value === 'bottom' ? 'bottom' : undefined })} className={INPUT}>
                    <option value="top">{t('capTop')}</option><option value="bottom">{t('capBottom')}</option>
                  </select>
                </Field>
                <Field label={t('font')}>
                  <input type="number" step={0.1} min={0.4} max={3} value={cur.font ?? 1} onChange={(e) => { const v = +e.target.value; patch(sel, { font: !v || v === 1 ? undefined : +clamp(v, 0.4, 3).toFixed(2) }) }} className={INPUT} />
                </Field>
                <Field label={t('fans')}><input type="number" min={0} max={4} value={cur.fans ?? ''} onChange={(e) => patch(sel, { fans: e.target.value === '' ? undefined : Math.max(0, Math.round(+e.target.value)) })} className={INPUT} /></Field>
                <Field label={t('orientation')}>
                  <select value={cur.orientation ?? ''} onChange={(e) => patch(sel, { orientation: (e.target.value || undefined) as 'horizontal' | 'vertical' | undefined })} className={INPUT}>
                    <option value="">—</option><option value="horizontal">{t('horizontal')}</option><option value="vertical">{t('vertical')}</option>
                  </select>
                </Field>
                <label className="col-span-2 flex flex-col gap-0.5 text-[11px] text-text-muted">{t('names')}
                  <input value={(cur.names ?? []).join(', ')} placeholder={t('namesHint')} onChange={(e) => { const v = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); patch(sel, { names: v.length ? v : undefined }) }} className={INPUT} />
                </label>
                <label className="flex items-center gap-1 text-[11px] text-text-muted"><input type="checkbox" checked={!!cur.lcd} onChange={(e) => patch(sel, { lcd: e.target.checked || undefined })} />LCD</label>
                <label className="flex items-center gap-1 text-[11px] text-text-muted"><input type="checkbox" checked={!!cur.rocker} onChange={(e) => patch(sel, { rocker: e.target.checked || undefined })} />rocker</label>
              </div>
            ) : <p className="text-[11px] text-text-muted">{picked.length > 1 ? t('pickedN', { n: picked.length }) : t('selectHint')}</p>}
          </div>
        </div>
      </div>
    </div>
  )
}
