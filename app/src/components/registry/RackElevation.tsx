'use client'
import { useInventory } from '@/hooks/useInventory'

// The rack view (/inventory/rack/<id>): an open-frame rack drawn with its U numbers, front and rear side by side,
// each device from its template. Next to it — the platform: tower machines and rack devices without a position.
// Editors drag a device to another U, from the platform into the rack, or back out (position cleared).
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { TEMPLATES } from '@/lib/devices'
import { across, GAP_MM, leftOf, mountable, narrow, onSide, snap, takenBy, topOf as top, unitsOf, widthOf, type RackSide, type Standing } from '@/lib/registry/rackSpace'
import { call } from './api'
import { CASE_MM } from '@/lib/face/auto'
import DeviceFace, { TowerFace, U_PX } from './DeviceFace'

export interface RackDevice extends Standing { role: string }
interface Props {
  rack: { id: number; name: string; heightU: number }; devices: RackDevice[]; canEdit: boolean
  /** called after a device was moved, for a page that holds its own copy of the list (Inventory) */
  onChanged?: () => void
  /** where a device opens; default its Inventory record (a server's own page, for one an agent answers for) */
  hrefOf?: (id: number) => string
}
type Side = RackSide
/** grabMm — where along the box it was taken */
interface Drag { dev: RackDevice; grabU: number; grabMm: number; overU: number | null; overMm: number; overPlatform: boolean; x: number; y: number }

const clashes = (all: RackDevice[], d: RackDevice, bottom: number, left = leftOf(d)) => takenBy(all, d, bottom, left) !== null

export default function RackElevation({ rack, devices, canEdit, onChanged, hrefOf }: Props) {
  const href = (id: number) => hrefOf?.(id) ?? `/inventory/${id}`
  useInventory()   // registers the site's own templates (data/templates), e.g. a provider router
  const t = useTranslations('registry')
  const router = useRouter()
  const [drag, setDrag] = useState<Drag | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const colRef = useRef<HTMLDivElement>(null)
  const platRef = useRef<HTMLDivElement>(null)
  const placed = useMemo(() => devices.filter((d) => d.rackId === rack.id && d.positionU !== null), [devices, rack.id])
  const platform = devices.filter((d) => !(d.rackId === rack.id && d.positionU !== null))
  const sub = (d: RackDevice) => t(`v.${d.role}` as 'v.server')

  // which U the pointer is over (bottom unit of the dragged device), or null outside the rack column
  const hitU = useCallback((y: number, x: number, dr: Drag): number | null => {
    const el = colRef.current
    if (!el || !mountable(dr.dev.templateId)) return null
    const r = el.getBoundingClientRect()
    if (x < r.left - 40 || x > r.right + 40 || y < r.top || y > r.bottom) return null
    const uFromTop = Math.floor((y - r.top) / U_PX)            // 0 = top unit
    const underPointer = rack.heightU - uFromTop
    const bottom = underPointer - dr.grabU
    return Math.max(1, Math.min(rack.heightU - unitsOf(dr.dev) + 1, bottom))
  }, [rack.heightU])
  // where along the shelf a narrow box goes: under the pointer, drawn to its neighbours and the ends (front column)
  const hitMm = useCallback((x: number, dr: Drag, u: number | null): number => {
    const el = colRef.current
    if (!narrow(dr.dev) || !el || u === null) return 0
    const r = el.getBoundingClientRect()
    return snap(placed, dr.dev, u, ((x - r.left) / r.width) * CASE_MM - dr.grabMm)
  }, [placed])

  useEffect(() => {
    if (!drag) return
    const move = (e: PointerEvent) => {
      const p = platRef.current?.getBoundingClientRect()
      const overPlatform = !!p && e.clientX >= p.left && e.clientX <= p.right && e.clientY >= p.top && e.clientY <= p.bottom
      setDrag((d) => {
        if (!d) return d
        const overU = overPlatform ? null : hitU(e.clientY, e.clientX, d)
        return { ...d, x: e.clientX, y: e.clientY, overPlatform, overU, overMm: hitMm(e.clientX, d, overU) }
      })
    }
    const up = async () => {
      const d = drag
      setDrag(null)
      let body: Record<string, unknown> | null = null
      const box = narrow(d.dev)
      if (d.overU !== null && (d.overU !== d.dev.positionU || d.dev.rackId !== rack.id || (box && d.overMm !== leftOf(d.dev)))) {
        if (clashes(placed, d.dev, d.overU, d.overMm)) { setErr(t('rackClash')); return }
        body = { rackId: rack.id, positionU: d.overU, rackMm: box ? d.overMm : null }
      } else if (d.overPlatform && d.dev.positionU !== null) body = { positionU: null }
      if (!body) return
      setBusy(true)
      const r = await call('PATCH', `/api/registry/device/${d.dev.id}`, body)
      setBusy(false)
      if (!r.ok) setErr(t('failed', { e: r.error }))
      else { setErr(null); router.refresh(); onChanged?.() }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up, { once: true })
    return () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [drag, placed, hitU, hitMm, rack.id, router, t, onChanged])

  const start = (dev: RackDevice, e: React.PointerEvent, grabU: number, grabMm = widthOf(dev) / 2) => {
    if (!canEdit || busy || e.button !== 0) return
    e.preventDefault()
    setDrag({ dev, grabU, grabMm, overU: dev.positionU, overMm: leftOf(dev), overPlatform: false, x: e.clientX, y: e.clientY })
  }

  const column = (side: Side, withRef: boolean) => {
    const preview = drag && drag.overU !== null ? { bottom: drag.overU, units: unitsOf(drag.dev), bad: clashes(placed, drag.dev, drag.overU, drag.overMm), x: across(drag.dev, side, drag.overMm, GAP_MM / 2) } : null
    return (
      <figure className="flex-1 min-w-[300px] max-w-[560px]">
        <figcaption className="text-sm font-medium text-text-primary mb-2">{t(side)}</figcaption>
        {/* rack frame: top cap, two posts with holes and U numbers, bottom cap with casters — one open-frame style for 1–48U */}
        <div className="rounded-md bg-hw-chassis-bottom border border-hw-chassis-border p-1.5 shadow-[0_2px_10px_rgba(0,0,0,0.35)]">
          <div className="h-2 rounded-xs bg-hw-edge mb-1" />
          <div className="flex">
            <Post n={rack.heightU} />
            <div ref={withRef ? colRef : undefined} className="relative flex-1 bg-black/25" style={{ height: rack.heightU * U_PX }}>
              {Array.from({ length: rack.heightU }, (_, i) => <div key={i} className="border-b border-white/4" style={{ height: U_PX }} />)}
              {shelves(placed.filter((d) => onSide(d, side))).map((s) => <Shelf key={s.u} style={{ top: (rack.heightU - s.u) * U_PX }} />)}
              {placed.map((d) => {
                const visible = onSide(d, side)
                const style = { top: (rack.heightU - top(d)) * U_PX, height: unitsOf(d) * U_PX, ...across(d, side) }
                const dragging = drag?.dev.id === d.id
                return (
                  <div key={d.id} style={style} className={`absolute px-px py-px ${dragging ? 'opacity-30' : ''} ${canEdit ? 'cursor-grab active:cursor-grabbing' : ''}`}
                    onPointerDown={(e) => {
                      const r = e.currentTarget.getBoundingClientRect()
                      const along = ((e.clientX - r.left) / r.width) * widthOf(d)
                      start(d, e, unitsOf(d) - 1 - Math.floor((e.clientY - r.top) / U_PX), side === 'front' ? along : widthOf(d) - along)
                    }}>
                    {visible
                      ? <Link href={href(d.id)} draggable={false} onClick={(e) => { if (canEdit) e.preventDefault() }} onDoubleClick={() => router.push(href(d.id))} className="block h-full" title={t('rackDragHint')}>
                          <DeviceFace slot templateId={d.templateId} role={d.role} side={side} name={d.name} sub={sub(d)} tone={clashes(placed, d, d.positionU as number) ? 'clash' : undefined} />
                        </Link>
                      : <DeviceFace templateId={d.templateId} side={side} name={d.name} sub="" tone="ghost" />}
                  </div>
                )
              })}
              {preview && (
                <div className={`absolute rounded-[3px] border-2 pointer-events-none ${preview.bad ? 'border-red-400 bg-red-500/15' : 'border-accent bg-accent/15'}`}
                  style={{ top: (rack.heightU - (preview.bottom + preview.units - 1)) * U_PX, height: preview.units * U_PX, ...preview.x }} />
              )}
            </div>
            <Post n={rack.heightU} right />
          </div>
          <div className="h-2 rounded-xs bg-hw-edge mt-1" />
          <div className="flex justify-between px-3"><span className="w-3 h-2 rounded-b-full bg-hw-edge" /><span className="w-3 h-2 rounded-b-full bg-hw-edge" /></div>
        </div>
      </figure>
    )
  }

  return (
    <div className="space-y-3">
      {err && <div role="alert" className="text-body text-red-400">{err}</div>}
      <div className="flex flex-wrap gap-4 items-start select-none">
        {column('front', true)}
        {column('rear', false)}
        <section ref={platRef} aria-label={t('platform')}
          className={`min-w-0 basis-full sm:min-w-[200px] sm:max-w-[360px] sm:flex-1 self-stretch rounded-lg border p-3 transition-colors ${drag?.overPlatform ? 'border-accent bg-accent/5' : 'border-dashed border-border'}`}>
          <h2 className="mb-3 flex items-center gap-1.5 text-sm font-medium text-text-primary">{t('platform')}</h2>
          {platform.length === 0 ? <p className="text-xs text-text-muted">—</p> : (
            <ul className="flex flex-wrap gap-3">
              {platform.map((d) => {
                const tower = !d.templateId || TEMPLATES[d.templateId] === undefined || TEMPLATES[d.templateId].kind === 'tower'
                return (
                  <li key={d.id} className={canEdit ? 'cursor-grab' : ''} onPointerDown={(e) => start(d, e, 0)}>
                    <Link href={href(d.id)} draggable={false} onClick={(e) => { if (canEdit) e.preventDefault() }} onDoubleClick={() => router.push(href(d.id))}>
                      {tower
                        ? <TowerFace name={d.name} sub={sub(d)} templateId={d.templateId} tone={drag?.dev.id === d.id ? 'drag' : undefined} />
                        : <div style={{ width: 220 * widthOf(d) / CASE_MM, height: unitsOf(d) * U_PX }}><DeviceFace slot templateId={d.templateId} role={d.role} side="front" name={d.name} sub={sub(d)} /></div>}
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
      </div>
      {drag && (
        <div className="fixed pointer-events-none z-50 px-2 py-1 rounded-sm bg-surface border border-accent text-xs text-text-primary shadow-lg"
          style={{ left: drag.x + 12, top: drag.y + 12 }}>
          {drag.dev.name}{drag.overU !== null ? ` → U${drag.overU}` : drag.overPlatform ? ` → ${t('platform')}` : ''}
        </div>
      )}
    </div>
  )
}

/** the units where boxes stand that are screwed to nothing: each has a shelf under it */
const shelves = (list: RackDevice[]) => [...new Set(list.filter(narrow).map((d) => d.positionU as number))].map((u) => ({ u }))

/** A 1U shelf: an ear at each post, a floor the boxes stand on and the lip in front of it. */
function Shelf({ style }: { style: React.CSSProperties }) {
  return (
    <div className="absolute inset-x-0 pointer-events-none" style={{ ...style, height: U_PX }} aria-hidden data-shelf>
      <span className="absolute inset-y-px left-0 w-[2px] rounded-xs bg-hw-edge" /><span className="absolute inset-y-px right-0 w-[2px] rounded-xs bg-hw-edge" />
      <span className="absolute inset-x-0 -bottom-px h-[3px] rounded-xs bg-hw-edge border-t border-white/15 shadow-[0_1px_2px_rgba(0,0,0,0.5)]" />
    </div>
  )
}

function Post({ n, right }: { n: number; right?: boolean }) {
  return (
    <div className={`w-7 shrink-0 bg-linear-to-b from-hw-edge to-hw-ear-bottom ${right ? 'ml-1' : 'mr-1'} rounded-xs`}>
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className={`flex items-center gap-0.5 ${right ? 'flex-row-reverse' : ''} px-0.5`} style={{ height: U_PX }}>
          <span className="w-1 h-1 rounded-[1px] bg-black/60" />
          <span className="flex-1 text-center text-[9px] text-text-muted tabular-nums">{n - i}</span>
        </div>
      ))}
    </div>
  )
}
