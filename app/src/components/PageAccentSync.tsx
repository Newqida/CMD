'use client'

import { useEffect } from 'react'
import { usePathname } from 'next/navigation'
import { accentForPath } from '@/lib/pageAccent'

// Sets --page-accent-r/g/b on <html> depending on the current path.
// The default (SSR) is already set in globals.css as teal, to avoid a flash.
//
// These vars drive:
//   .text-page-accent / .bg-page-accent-15 / .border-page-accent-30 utility classes
//   the active Sidebar item
//   PageHeading kanji underline / decorator
//   accent buttons inside pages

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
