'use client'

// The site switcher above the map. With one site it does not appear at all: a single-site CMD should not be
// made to look like a hierarchy it does not have. With several, "all" is the summary view and each chip
// narrows the map to that site alone.

import { Building2 } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { ServerSite } from '@/lib/agentServers'

/** null means every site at once. */
export type SiteChoice = number | null | 'none'

/** The key a site is addressed by in the switcher: an id, or 'none' for the servers in no site yet. */
export const siteKey = (siteId: number | null): SiteChoice => (siteId === null ? 'none' : siteId)

function dot(site: ServerSite): string {
  if (site.health.unreachable) return 'bg-bad'
  if (site.health.quiet > 0) return 'bg-warn'
  return 'bg-accent'
}

export default function SiteSwitcher({ sites, chosen, onChoose }: {
  sites: ServerSite[]
  chosen: SiteChoice
  onChoose: (choice: SiteChoice) => void
}) {
  const t = useTranslations('servers')
  if (sites.length < 2) return null

  const chip = (active: boolean) =>
    `flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs transition-colors ${
      active
        ? 'border-accent/60 text-text-primary bg-surface'
        : 'border-border text-text-muted hover:text-text-primary hover:border-accent/40'
    }`

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" onClick={() => onChoose(null)} className={chip(chosen === null)}>
        <Building2 size={13} className="text-accent" />
        {t('allSites')}
      </button>
      {sites.map((st) => {
        const key = siteKey(st.siteId)
        return (
          <button type="button" key={String(key)} onClick={() => onChoose(key)} className={chip(chosen === key)}
            title={st.health.unreachable ? t('siteUnreachableShort') : undefined}>
            <span className={`w-1.5 h-1.5 rounded-full ${dot(st)}`} />
            {st.siteName ?? t('noSite')}
            <span className="text-text-muted">{st.health.servers}</span>
          </button>
        )
      })}
    </div>
  )
}
