'use client'

// Рисунок фиксированной «проектной» ширины, который целиком масштабируется под доступное место —
// как картинка: при узком окне, на телефоне или при зуме браузера элементы внутри не наезжают друг на друга,
// потому что их взаимное расположение не меняется. Меньше minScale не сжимаем — дальше включается
// горизонтальная прокрутка, чтобы подписи оставались читаемыми.
// Важно: элементы с position: fixed (всплывающие подсказки) держать СНАРУЖИ — внутри transform они позиционируются неверно.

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
