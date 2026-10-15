'use client'

// A drawing with a fixed "design" width that scales as a whole to the available space —
// like an image: in a narrow window, on a phone or with browser zoom the elements inside never overlap,
// because their relative positions do not change. Never shrinks below minScale — after that
// horizontal scrolling kicks in so the labels stay readable.
// Important: keep position: fixed elements (popup tooltips) OUTSIDE — inside a transform they are positioned wrongly.

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

export default function ScaleToFit({ width, minScale = 0.5, className, children }: {
  width: number; minScale?: number; className?: string; children: ReactNode
}) {
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<{ k: number; h: number | undefined; pad: number }>({ k: 1, h: undefined, pad: 0 })

  useLayoutEffect(() => {
    const o = outer.current, i = inner.current
    if (!o || !i) return
    const update = () => {
      const k = Math.max(minScale, Math.min(1, o.clientWidth / width))
      setBox({ k, h: i.offsetHeight * k, pad: Math.max(0, (o.clientWidth - width * k) / 2) })
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(o); ro.observe(i)
    return () => ro.disconnect()
  }, [width, minScale])

  return (
    <div ref={outer} className={className} style={{ height: box.h, overflowX: box.k === minScale ? 'auto' : 'hidden', overflowY: 'hidden' }}>
      <div ref={inner} style={{ width, marginLeft: box.pad, transform: `scale(${box.k})`, transformOrigin: 'top left' }}>
        {children}
      </div>
    </div>
  )
}
