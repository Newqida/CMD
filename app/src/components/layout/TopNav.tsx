'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { NAVIGATION, isNavActive } from '@/lib/navigation'
import {
  LogOut,
  Database,
  Loader2,
  Check,
  AlertTriangle,
} from 'lucide-react'
import AmbientPills from './AmbientPills'
import { useBackupRun } from '@/lib/useBackupRun'

// TopNav — a floating translucent top bar used by the top-menu presets.
// Always in the DOM, shown through CSS (`.top-nav`). The sidebar
// is hidden at the same time (`aside.main-sidebar`).
// The menu list is shared with Sidebar.tsx (lib/navigation.ts) — both offer the same
// navigation, only the layout differs.

// Localisation keys — messages/*.json → nav.*

function BackupPill() {
  const t = useTranslations('backup')
  const { state, run } = useBackupRun()

  const Icon = state === 'running' ? Loader2
             : state === 'ok'      ? Check
             : state === 'err'     ? AlertTriangle
             : Database

  return (
    <button aria-label={t('postgres')}
      type="button"
      onClick={run}
      disabled={state === 'running'}
      title={t('postgres')}
      className="p-2 rounded-full bg-accent/15 text-accent hover:bg-accent/25 border border-accent/30 transition-colors disabled:opacity-70"
    >
      <Icon size={13} className={state === 'running' ? 'animate-spin' : ''} />
    </button>
  )
}

export default function TopNav() {
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')

  return (
    <nav className="top-nav sticky top-0 z-20 mx-4 mt-4 rounded-full backdrop-blur-lg bg-surface/40 border border-hover/10 px-4 py-2 flex items-center gap-3 shadow-lg">
      <Link
        href="/"
        className="flex items-center gap-2 pr-2 border-r border-hover/10 mr-1"
      >
        <span className="w-7 h-7 rounded-full bg-accent text-background flex items-center justify-center text-body shrink-0">
          N
        </span>
        <span className="text-text-primary text-body">CMD</span>
      </Link>

      <div className="flex items-center gap-1 flex-1 min-w-0 overflow-x-auto">
        {NAVIGATION.map((item) => {
          const isActive = isNavActive(item, pathname)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-body transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-page-accent-15 text-page-accent border border-page-accent-30'
                  : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
              }`}
            >
              <Icon size={13} />
              <span>{tNav(item.key)}</span>
            </Link>
          )
        })}
      </div>

      <AmbientPills />

      <div className="flex items-center gap-1 pl-2 border-l border-hover/10">
        <BackupPill />
        <button aria-label={tCommon('signOut')}
          onClick={() => signOut({ callbackUrl: '/login' })}
          title={tCommon('signOut')}
          className="p-2 rounded-full text-text-muted hover:text-red-400 hover:bg-red-400/10 transition-colors text-xs"
        >
          <LogOut size={13} />
        </button>
      </div>
    </nav>
  )
}
