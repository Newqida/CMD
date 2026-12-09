'use client'

import { useInventory, useModules } from '@/hooks/useInventory'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { navItems, isNavActive } from '@/lib/navigation'
import type { NavSeed } from '@/lib/navSeed'
import AccountMenu from './AccountMenu'

// Localisation keys — match messages/*.json → nav.*

export default function Sidebar({ initialModules, initialName, initialPlatform }: NavSeed) {
  const invSite = useInventory()
  const siteName = invSite?.host.displayName || invSite?.host.name || initialName
  // the menu is built from what the server already knew: a module that is off must never be on the screen,
  // not even for the second it takes /api/inventory to answer
  const mod = useModules(initialModules)
  const platform = invSite?.platform ?? initialPlatform
  const pathname = usePathname()
  const tNav = useTranslations('nav')

  return (
    <aside className="main-sidebar w-56 sticky top-0 h-screen bg-surface border-r border-border flex flex-col overflow-y-auto shrink-0">
      {/* Logo: a round accent badge + a pill with the text CMD */}
      <Link
        href="/"
        className="px-4 py-5 flex items-center gap-3 hover:bg-hover/5 transition-colors"
      >
        <span className="w-9 h-9 rounded-full bg-accent text-background flex items-center justify-center text-body shrink-0">
          {(siteName[0] ?? 'C').toUpperCase()}
        </span>
        <span className="sb-text flex flex-col">
          <span className="text-text-primary text-body tracking-[0.15em]">CMD</span>
          <span className="text-text-muted text-xs">{siteName}</span>
        </span>
      </Link>

      <div className="sb-text px-4 pt-3 pb-2">
        <span className="text-text-muted text-xs">
          {tNav('main')}
        </span>
      </div>

      <nav className="flex-1 px-3 space-y-1">
        {navItems(mod, platform).map((item) => {
          const isActive = isNavActive(item, pathname)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? 'page' : undefined}
              title={tNav(item.key)}
              className={`flex items-center gap-3 px-3 py-2 rounded-lg text-body transition-colors ${
                isActive
                  ? 'bg-page-accent-10 text-page-accent border border-page-accent-30'
                  : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
              }`}
            >
              <Icon size={16} />
              <span className={`sb-text ${isActive ? 'font-medium' : ''}`}>{tNav(item.key)}</span>
            </Link>
          )
        })}
      </nav>

      <div className="p-3">
        <AccountMenu />
      </div>
    </aside>
  )
}
