'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Menu, X } from 'lucide-react'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { navItems, isNavActive } from '@/lib/navigation'
import type { NavSeed } from '@/lib/navSeed'
import AmbientPills from './AmbientPills'
import AccountMenu from './AccountMenu'
import { useInventory, useModules } from '@/hooks/useInventory'

// TopNav — a floating translucent top bar used by the top-menu presets.
// Always in the DOM, shown through CSS (`.top-nav`). The sidebar
// is hidden at the same time (`aside.main-sidebar`).
// The menu list is shared with Sidebar.tsx (lib/navigation.ts) — both offer the same
// navigation, only the layout differs.

// Localisation keys — messages/*.json → nav.*

export default function TopNav({ initialModules, initialName, initialPlatform }: NavSeed) {
  const inv = useInventory()
  // the same rule as the sidebar: what the server already knew decides the first frame, so a module that is
  // off is never on the screen even for a moment
  const mod = useModules(initialModules)
  const platform = inv?.platform ?? initialPlatform
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const site = inv?.host.displayName || inv?.host.name || initialName || 'CMD'
  // phone / narrow window: the sections open as a side panel instead of a strip that has to be scrolled
  const [open, setOpen] = useState(false)
  const [prevPath, setPrevPath] = useState(pathname)
  if (prevPath !== pathname) { setPrevPath(pathname); setOpen(false) }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('keydown', onKey)
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow }
  }, [open])

  return (
    <>
    <nav className="top-nav sticky top-0 z-20 mx-4 mt-4 rounded-full backdrop-blur-lg bg-surface/40 border border-hover/10 px-4 py-2 flex items-center gap-3 shadow-lg">
      <button type="button" onClick={() => setOpen(true)} aria-label={tNav('menu')} aria-expanded={open}
        className="lg:hidden -ml-1 p-1.5 rounded-full text-text-primary hover:bg-hover/5">
        <Menu size={18} />
      </button>
      <Link
        href="/"
        className="top-nav-brand flex items-center gap-2 pr-2 border-r border-hover/10 mr-1"
      >
        <span className="w-7 h-7 rounded-full bg-accent text-background flex items-center justify-center text-body shrink-0">
          {site[0]!.toUpperCase()}
        </span>
        <span className="text-text-primary text-body">CMD</span>
      </Link>

      <div className="top-nav-items hidden lg:flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
        {navItems(mod, platform).map((item) => {
          const isActive = isNavActive(item, pathname)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-body transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-page-accent-15 text-page-accent border border-page-accent-30'
                  : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
              }`}
            >
              <Icon size={14} />
              <span>{tNav(item.key)}</span>
            </Link>
          )
        })}
      </div>

      <AmbientPills />

      <div className="top-nav-end pl-2 border-l border-hover/10">
        <AccountMenu compact />
      </div>
    </nav>
    {open && typeof document !== 'undefined' && createPortal(
      <div className="fixed inset-0 z-[90] lg:hidden" role="dialog" aria-modal="true" aria-label={tNav('menu')}>
        <button type="button" aria-label={tNav('closeMenu')} onClick={() => setOpen(false)} className="absolute inset-0 bg-black/60 backdrop-blur-xs" />
        <aside className="absolute left-0 top-0 bottom-0 w-64 max-w-[80vw] bg-surface border-r border-border shadow-2xl flex flex-col">
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <span className="text-text-primary text-body">{site}</span>
            <button type="button" onClick={() => setOpen(false)} aria-label={tNav('closeMenu')} className="p-1 text-text-muted hover:text-text-primary"><X size={18} /></button>
          </div>
          <ul className="flex-1 overflow-y-auto py-2">
            {navItems(mod, platform).map((item) => {
              const active = isNavActive(item, pathname)
              const Icon = item.icon
              return (
                <li key={item.href}>
                  <Link href={item.href} aria-current={active ? 'page' : undefined}
                    className={`flex items-center gap-3 px-4 py-2.5 text-body ${active ? 'text-page-accent bg-page-accent-15 border-l-2 border-page-accent-30' : 'text-text-muted hover:text-text-primary border-l-2 border-transparent'}`}>
                    <Icon size={16} /> {tNav(item.key)}
                  </Link>
                </li>
              )
            })}
          </ul>
        </aside>
      </div>,
      document.body,
    )}
    </>
  )
}
