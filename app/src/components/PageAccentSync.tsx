'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { accentForPath } from '@/lib/pageAccent'

// Устанавливает --page-accent-r/g/b на <html> в зависимости от текущего пути.
// Дефолт (SSR) уже задан в globals.css как teal, чтобы избежать flash.
//
// Через эти vars работают:
//   .text-page-accent / .bg-page-accent-15 / .border-page-accent-30 utility classes
//   Sidebar активный item
//   PageHeading kanji underline / decorator
//   Кнопки-акценты внутри страниц

export default function PageAccentSync() {
  const pathname = usePathname()
  useEffect(() => {
    const a = accentForPath(pathname ?? '/')
    const root = document.documentElement
    root.style.setProperty('--page-accent-r', String(a.rgb[0]))
    root.style.setProperty('--page-accent-g', String(a.rgb[1]))
    root.style.setProperty('--page-accent-b', String(a.rgb[2]))
    root.setAttribute('data-page-accent', a.name)
  }, [pathname])
  return null
}
