'use client'

// The narrow column of quick actions on the left in the Graphite theme (themes.css shows it only there, on wide
// screens): light / dark, the guide, settings, sign out. Sections live in the pill menu on top.
import Link from 'next/link'
import { useMounted } from '@/lib/useMounted'
import { useTheme } from 'next-themes'
import { signOut } from 'next-auth/react'
import { useTranslations } from 'next-intl'
import { Sun, Moon, BookOpen, Settings, LogOut } from 'lucide-react'

const BTN = 'w-9 h-9 rounded-full flex items-center justify-center text-text-muted hover:text-text-primary hover:bg-hover/5 transition-colors'

export default function QuickRail() {
  const t = useTranslations('rail')
  const tc = useTranslations('common')
  const { resolvedTheme, setTheme } = useTheme()
  const mounted = useMounted()
  const dark = mounted && resolvedTheme === 'dark'
  return (
    <aside className="quick-rail" aria-label={t('label')}>
      <div className="quick-rail-group">
        <button type="button" className={`${BTN} ${mounted && !dark ? 'bg-hover/5 text-text-primary' : ''}`} onClick={() => setTheme('light')} title={t('light')} aria-label={t('light')}><Sun size={16} /></button>
        <button type="button" className={`${BTN} ${dark ? 'bg-hover/5 text-text-primary' : ''}`} onClick={() => setTheme('dark')} title={t('dark')} aria-label={t('dark')}><Moon size={16} /></button>
      </div>
      <div className="quick-rail-group">
        <Link href="/wiki/guide" className={BTN} title={t('guide')} aria-label={t('guide')}><BookOpen size={16} /></Link>
        <Link href="/settings" className={BTN} title={t('settings')} aria-label={t('settings')}><Settings size={16} /></Link>
        <button type="button" className={`${BTN} hover:text-red-400`} onClick={() => signOut({ callbackUrl: '/login' })} title={tc('signOut')} aria-label={tc('signOut')}><LogOut size={16} /></button>
      </div>
    </aside>
  )
}
