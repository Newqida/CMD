'use client'

import { useInventory } from '@/hooks/useInventory'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { signOut } from 'next-auth/react'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { NAVIGATION, isNavActive } from '@/lib/navigation'
import {
  LogOut,
  Database,
  Loader2,
  Check,
  AlertTriangle,
} from 'lucide-react'

// Ключи локализации — соответствуют messages/*.json → nav.*

// Backup pill — компактный CTA внизу sidebar (как у прототипа "LOREM" кнопка).
// Триггерит /api/backup/run — та же логика что и в /settings BackupSection,
// но одним кликом. Статус (idle/running/ok/err) показывается прямо в кнопке.
function BackupPill() {
  const t = useTranslations('backup')
  const [state, setState] = useState<'idle' | 'running' | 'ok' | 'err'>('idle')

  const run = async () => {
    if (state === 'running') return
    setState('running')
    try {
      const res = await fetch('/api/backup/run', { method: 'POST' })
      setState(res.ok ? 'ok' : 'err')
      setTimeout(() => setState('idle'), 4000)
    } catch {
      setState('err')
      setTimeout(() => setState('idle'), 4000)
    }
  }

  const label = state === 'running' ? t('running')
              : state === 'ok'      ? t('done')
              : state === 'err'     ? t('failed')
              : t('runNow')

  const Icon = state === 'running' ? Loader2
             : state === 'ok'      ? Check
             : state === 'err'     ? AlertTriangle
             : Database

  const bg = state === 'ok'  ? 'bg-accent text-background'
           : state === 'err' ? 'bg-red-500 text-white'
           : 'bg-accent text-background hover:bg-accent/90'

  return (
    <button
      type="button"
      onClick={run}
      disabled={state === 'running'}
      className={`w-full flex items-center justify-center gap-2 px-4 py-2 rounded-full text-xs font-medium transition-colors disabled:opacity-70 ${bg}`}
    >
      <Icon size={13} className={state === 'running' ? 'animate-spin' : ''} />
      {label}
    </button>
  )
}

export default function Sidebar() {
  const invSite = useInventory()
  const siteName = invSite?.host.displayName || invSite?.host.name || ''
  const pathname = usePathname()
  const tNav = useTranslations('nav')
  const tCommon = useTranslations('common')
  const tBackup = useTranslations('backup')

  return (
    <aside className="main-sidebar w-56 sticky top-0 h-screen bg-surface border-r border-border flex flex-col overflow-y-auto shrink-0">
      {/* Логотип: круглый accent + pill с текстом CMD — как в прототипе */}
      <Link
        href="/"
        className="px-4 py-5 flex items-center gap-3 hover:bg-hover/5 transition-colors"
      >
        <span className="w-9 h-9 rounded-full bg-accent text-background flex items-center justify-center font-bold text-sm shrink-0">
          {(siteName[0] ?? 'C').toUpperCase()}
        </span>
        <span className="flex flex-col">
          <span className="text-text-primary font-bold text-sm tracking-[0.15em]">CMD</span>
          <span className="text-text-muted text-[0.6875rem] tracking-wider">{siteName}</span>
        </span>
      </Link>

      <div className="px-4 pt-3 pb-2">
        <span className="text-text-muted text-[0.6875rem] tracking-[0.2em] font-medium uppercase">
          {tNav('main')}
        </span>
      </div>

      <nav className="flex-1 px-3 space-y-1">
        {NAVIGATION.map((item) => {
          const isActive = isNavActive(item, pathname)
          const Icon = item.icon
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                isActive
                  ? 'bg-page-accent-10 text-page-accent border border-page-accent-30'
                  : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
              }`}
            >
              <Icon size={16} />
              <span className={isActive ? 'font-medium' : ''}>{tNav(item.key)}</span>
            </Link>
          )
        })}
      </nav>

      {/* Backup CTA + logout — pill style как у прототипа "LOREM" */}
      <div className="p-4 space-y-3">
        <div className="rounded-xl border border-border bg-background/50 p-3 space-y-2">
          <div>
            <p className="text-text-primary text-xs font-medium">{tBackup('postgres')}</p>
            <p className="text-text-muted text-[0.6875rem]">{tBackup('autoDaily')}</p>
          </div>
          <BackupPill />
        </div>

        <button
          onClick={() => signOut({ callbackUrl: '/login' })}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs text-text-muted hover:text-red-400 hover:bg-red-400/5 transition-colors"
        >
          <LogOut size={14} />
          {tCommon('signOut')}
        </button>
      </div>
    </aside>
  )
}
