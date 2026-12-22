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

export default function CableLayer({ cables, view = '', hover, children }: {
  cables: Cable[]
  /** which side of the devices is drawn: turned round, the ports are elsewhere and the ends are looked for again */
  view?: string
  hover: Hover; children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [drawn, setDrawn] = useState<Drawn[]>([])
  const key = cables.map(c => `${c.id}|${c.color}|${c.opacity}`).join(';')

  useLayoutEffect(() => {
    const root = box.current
    if (!root) return
    const measure = () => {
      const r = root.getBoundingClientRect()
      const k = root.offsetWidth ? r.width / root.offsetWidth : 1
      const find = (e: CableEnd) => {
        const dev = root.querySelector<HTMLElement>(`[data-dev="${CSS.escape(e.dev)}"]`)
        const names = e.anchor === undefined ? [] : Array.isArray(e.anchor) ? e.anchor : [e.anchor]
        const port = names.map(a => dev?.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(a)}"]`)).find(Boolean)
        const el = names.length && !(e.fallback && !port) ? port : dev?.querySelector<HTMLElement>('[data-chassis]') ?? dev
        if (!el) return null
        const b = el.getBoundingClientRect()
        return { x: (b.left + b.width / 2 - r.left) / k, top: (b.top - r.top) / k, bottom: (b.bottom - r.top) / k, hidden: names.length > 0 && !port }
      }
      const out: Drawn[] = []
      for (const c of cables) {
        const a = find(c.from), b = find(c.to)
        // both plugs are on the side turned away: the cable is seen from there
        if (!a || !b || (a.hidden && b.hidden)) continue
        const at = (p: typeof a, edge: CableEnd['edge']) => (edge === 'top' ? p.top : edge === 'center' ? (p.top + p.bottom) / 2 : p.bottom)
        if (c.vertical) { out.push({ id: c.id, c, d: `M ${a.x} ${at(a, c.from.edge)} L ${a.x} ${at(b, c.to.edge)}` }); continue }
        // it leaves the upper box downwards and enters the lower one from above, whichever end was written first;
        // between two boxes standing side by side it hangs below them
        const [up, low] = a.top <= b.top ? [a, b] : [b, a]
        const beside = low.top < up.bottom
        const y1 = up.bottom, y2 = beside ? low.bottom : low.top, dy = Math.max(30, Math.abs(y2 - y1) * 0.5)
        out.push({ id: c.id, c, d: `M ${up.x} ${y1} C ${up.x} ${y1 + dy}, ${low.x} ${beside ? y2 + dy : y2 - dy}, ${low.x} ${y2}` })
      }
      setDrawn(out)
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- cables are compared by their key
  }, [key, view])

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
