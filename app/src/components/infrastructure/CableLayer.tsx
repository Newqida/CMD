'use client'
// Cables between devices of the detailed view, drawn over the faces. Ends are found by `data-dev` (the device)
// and `data-anchor` (the port inside it), so the cable follows the port wherever the template puts it.
// Coordinates are measured in the unscaled drawing (ScaleToFit scales it with a transform).
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Hover } from './HardwareRackParts'

/** a cable end: the device, the port (first of the candidates the template has) and which edge of it;
 *  `fallback` — when the face has none of those ports (the other side is shown), end at the chassis instead */
export interface CableEnd { dev: string; anchor?: string | string[]; edge?: 'top' | 'bottom' | 'center'; fallback?: boolean }
export interface Cable { id: string; from: CableEnd; to: CableEnd; color: string; dashed?: boolean; opacity?: number; tip?: ReactNode; vertical?: boolean }

interface Drawn { id: string; d: string; c: Cable }

export default function CableLayer({ cables, hover, children }: { cables: Cable[]; hover: Hover; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState<Drawn[]>([])
  const key = cables.map(c => `${c.id}|${c.color}|${c.opacity}`).join(';')

  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    const measure = () => {
      const r = root.getBoundingClientRect()
      const k = root.offsetWidth ? r.width / root.offsetWidth : 1
      const point = (e: CableEnd, fallbackX?: number) => {
        const dev = root.querySelector<HTMLElement>(`[data-dev="${CSS.escape(e.dev)}"]`)
        const names = e.anchor === undefined ? [] : Array.isArray(e.anchor) ? e.anchor : [e.anchor]
        const found = names.map(a => dev?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(a)}"]`)).find(Boolean)
        const el = names.length && !(e.fallback && !found) ? found : dev?.querySelector<HTMLElement>('[data-chassis]') ?? dev
        if (!el) return null
        const b = el.getBoundingClientRect()
        const x = fallbackX ?? (b.left + b.width / 2 - r.left) / k
        const y = ((e.edge === 'top' ? b.top : e.edge === 'center' ? b.top + b.height / 2 : b.bottom) - r.top) / k
        return { x, y }
      }
      const out: Drawn[] = []
      for (const c of cables) {
        const a = point(c.from)
        if (!a) continue
        const b = point(c.to, c.vertical ? a.x : undefined)
        if (!b) continue
        const dy = Math.max(30, Math.abs(b.y - a.y) * 0.5)
        out.push({ id: c.id, c, d: c.vertical ? `M ${a.x} ${a.y} L ${b.x} ${b.y}` : `M ${a.x} ${a.y} C ${a.x} ${a.y + dy}, ${b.x} ${b.y - dy}, ${b.x} ${b.y}` })
      }
      setDrawn(out)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cables are compared by their key
  }, [key])

  return (
    <div ref={box} className="relative">
      {children}
      <svg className="absolute inset-0 w-full h-full overflow-visible" style={{ pointerEvents: 'none' }} aria-hidden>
        {drawn.map(({ id, d, c }) => (
          <g key={id}>
            <path d={d} fill="none" stroke={c.color} strokeWidth="1.6" strokeDasharray={c.dashed === false ? undefined : '4 5'} opacity={c.opacity ?? 0.8} className="hw-cable" />
            {c.tip && <path d={d} fill="none" stroke="transparent" strokeWidth="14" style={{ pointerEvents: 'stroke', cursor: 'default' }} {...hover(c.tip)} />}
          </g>
        ))}
      </svg>
    </div>
  )
}
