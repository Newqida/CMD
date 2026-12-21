'use client'

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { UserRound, Palette, ShieldCheck, RadioTower, Puzzle, Server, Network } from 'lucide-react'

import { TABS, type SettingsTab } from './tabs'

// Settings tabs as links (?tab=…) — page.tsx reads searchParams and renders the matching section.
const ICONS: Record<SettingsTab, typeof UserRound> = { account: UserRound, appearance: Palette, access: ShieldCheck, agents: RadioTower, sources: Network, modules: Puzzle, system: Server }

export default function SettingsTabs({ current, isAdmin }: { current: SettingsTab; isAdmin: boolean }) {
  const t = useTranslations('settings.tabs')
  return (
    <nav className="settings-tabs tab-strip flex gap-1 border-b border-border -mx-1 px-1 pb-px">
      {TABS.filter(x => !x.adminOnly || isAdmin).map(({ id }) => {
        const Icon = ICONS[id]
        const active = current === id
        return (
          <Link key={id} href={`/settings?tab=${id}`} aria-current={active ? 'page' : undefined}
            className={`flex items-center gap-2 px-3 py-2 text-body whitespace-nowrap border-b-2 -mb-px transition-colors ${
              active ? 'border-accent text-accent' : 'border-transparent text-text-muted hover:text-text-primary'}`}>
            <Icon size={14} /> {t(id)}
          </Link>
        )
      })}
    </nav>
  )
}
