'use client'

// The signed-in account at the bottom of the sidebar (full) or at the right of the top menu (compact):
// initials, name and role; a click opens the account settings, the button next to it signs out.
import Link from 'next/link'
import { useSession } from 'next-auth/react'
import { leave } from '@/lib/leave'
import { useTranslations } from 'next-intl'
import { LogOut } from 'lucide-react'

const initials = (s: string) => s.split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('') || '?'

export default function AccountMenu({ compact = false }: { compact?: boolean }) {
  const { data } = useSession()
  const t = useTranslations('account')
  const tc = useTranslations('common')
  const name = data?.user?.name ?? ''
  const role = (data?.user as { role?: string } | undefined)?.role ?? ''
  const avatar = (
    <span className="account-avatar w-8 h-8 rounded-full bg-accent/15 text-accent border border-accent/30 flex items-center justify-center text-xs font-medium shrink-0">
      {initials(name)}
    </span>
  )
  const out = (
    <button type="button" onClick={() => void leave()} title={tc('signOut')} aria-label={tc('signOut')}
      className="p-2 rounded-full text-text-muted hover:text-red-400 hover:bg-red-400/10 transition-colors shrink-0">
      <LogOut size={14} />
    </button>
  )
  if (compact) {
    return (
      <div className="flex items-center gap-1">
        <Link href="/settings?tab=account" title={t('open')} aria-label={t('open')} className="rounded-full hover:opacity-80">{avatar}</Link>
        {out}
      </div>
    )
  }
  return (
    <div className="account-card flex items-center gap-2 rounded-xl border border-border bg-background/50 p-2">
      <Link href="/settings?tab=account" title={t('open')} className="flex items-center gap-2.5 min-w-0 flex-1 rounded-lg p-1 hover:bg-hover/5 transition-colors">
        {avatar}
        <span className="sb-text min-w-0">
          <span className="block text-body text-text-primary truncate">{name || '—'}</span>
          <span className="block text-xs text-text-muted">{role ? t(`role.${role}` as 'role.admin') : ''}</span>
        </span>
      </Link>
      <span className="sb-text">{out}</span>
    </div>
  )
}
