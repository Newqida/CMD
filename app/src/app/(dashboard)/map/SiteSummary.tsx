'use client'

// What every site adds up to, above the map: how many servers it has, how many are reporting right now, and
// when anything there was last heard from. One line per site, so a hub looking after five of them answers
// "is everything alright" without any zooming.

import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ArrowUpRight } from 'lucide-react'
import type { ServerSite } from '@/lib/agentServers'
import { siteKey, type SiteChoice } from './SiteSwitcher'

const ago = (iso: string | null): string | null => (iso ? new Date(iso).toLocaleString() : null)

export default function SiteSummary({ sites, onChoose }: {
  sites: ServerSite[]
  onChoose: (choice: SiteChoice) => void
}) {
  const t = useTranslations('servers')
  if (sites.length < 2) return null

  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
      {sites.map((st) => {
        const h = st.health
        const tone = h.unreachable ? 'border-bad/50' : h.quiet > 0 ? 'border-warn/40' : 'border-border'
        return (
          <button type="button" key={String(siteKey(st.siteId))} onClick={() => onChoose(siteKey(st.siteId))}
            className={`text-left rounded-xl border ${tone} bg-surface/60 px-3 py-2 hover:border-accent/60 transition-colors`}>
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium text-text-primary truncate">{st.siteName ?? t('noSite')}</span>
              {st.clientName && <span className="text-xs text-text-muted truncate">{st.clientName}</span>}
              <span className="ml-auto text-xs text-text-muted shrink-0">
                {h.unreachable ? t('siteUnreachableShort') : t('reportingOfX', { n: h.reporting, total: h.servers })}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-text-muted">
              {h.quiet > 0 && <span className="text-warn">{t('quietN', { n: h.quiet })}</span>}
              {h.collected > 0 && <span>{t('collectedN', { n: h.collected })}</span>}
              {h.revoked > 0 && <span>{t('revokedN', { n: h.revoked })}</span>}
              {h.lastSeenAt && <span className="ml-auto">{t('lastReport', { when: ago(h.lastSeenAt) ?? '—' })}</span>}
            </div>
            {/* the site's own page: its servers, and the machines of its platform when it has one */}
            {st.siteId !== null && (
              <Link href={`/sites/${st.siteId}`} onClick={(e) => e.stopPropagation()}
                className="mt-1 inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent">
                {t('openSite')}<ArrowUpRight size={12} />
              </Link>
            )}
          </button>
        )
      })}
    </div>
  )
}
