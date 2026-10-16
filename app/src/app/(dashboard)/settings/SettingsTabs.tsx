'use client'

import Link from 'next/link'
import InfoHint from '@/components/InfoHint'
import { useTranslations } from 'next-intl'
import { CheckCircle2, PlusCircle, ShieldCheck } from 'lucide-react'

// Client component, links to ?tab=... — the server-side page.tsx reads
// searchParams and renders the matching section.
export type SettingsTab = 'installed' | 'access' | 'configure'

const HREF_BY_TAB: Record<SettingsTab, string> = {
  installed: '/settings',
  access: '/settings?tab=access',
  configure: '/settings?tab=configure',
}

interface Props {
  current: SettingsTab
  isAdmin: boolean
}

export default function SettingsTabs({ current, isAdmin }: Props) {
  const t = useTranslations('settings.tabs')

  const tabs: Array<{ id: SettingsTab; icon: typeof CheckCircle2; label: string; adminOnly?: boolean }> = [
    { id: 'installed', icon: CheckCircle2, label: t('installed') },
    { id: 'access',    icon: ShieldCheck,  label: t('access'),    adminOnly: true },
    { id: 'configure', icon: PlusCircle,   label: t('configure') },
  ]

  const visibleTabs = tabs.filter(x => !x.adminOnly || isAdmin)

  return (
    <div className="border-b border-border">
      <div className="flex gap-1 flex-wrap">
        {visibleTabs.map(({ id, icon: Icon, label }) => {
          const active = current === id
          return (
            <Link
              key={id}
              href={HREF_BY_TAB[id]}
              className={`flex items-center gap-2 px-4 py-2 text-body border-b-2 transition-colors ${
                active
                  ? 'border-accent text-accent'
                  : 'border-transparent text-text-muted hover:text-text-primary hover:border-border'
              }`}
            >
              <Icon size={14} />
              {label}
            </Link>
          )
        })}
        <span className="ml-auto self-center pr-1"><InfoHint align="right" text={t(`${current}Hint`)} /></span>
      </div>
    </div>
  )
}
