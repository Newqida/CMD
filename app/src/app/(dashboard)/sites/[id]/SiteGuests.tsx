'use client'

// The machines of a site's own Proxmox. Read-only: this site is somewhere else, and a power button that
// reaches across a tunnel needs its own token, its own confirmation and its own audit trail.

import { useTranslations } from 'next-intl'
import { Server, CircleAlert } from 'lucide-react'
import type { SitePlatform } from '@/lib/proxmoxSite'

function bytes(b: number | null): string {
  if (b === null || !Number.isFinite(b)) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0, v = b
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(1)} ${u[i]}`
}

export default function SiteGuests({ platform }: { platform: SitePlatform }) {
  const t = useTranslations('servers.sitePlatform')
  const running = platform.guests.filter((g) => g.status === 'running').length

  return (
    <section className="bg-surface border border-border rounded-xl">
      <header className="px-4 py-3 border-b border-border flex items-center gap-2 flex-wrap">
        <Server size={15} className="text-accent" />
        <h2 className="text-sm font-medium text-text-primary">{t('title')}</h2>
        <span className="text-xs text-text-muted font-mono">{platform.url}</span>
        {!platform.error && (
          <span className="ml-auto text-xs text-text-muted">
            {t('counts', { running, total: platform.guests.length })}
          </span>
        )}
      </header>

      {platform.error ? (
        <p className="px-4 py-6 text-center text-xs text-text-muted flex items-center justify-center gap-2">
          <CircleAlert size={14} className="text-bad" />
          {t('unreachable', { why: platform.error })}
        </p>
      ) : platform.guests.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-text-muted">{t('empty')}</p>
      ) : (
        <div className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted">
                <th className="text-left py-2 pr-4">{t('vmid')}</th>
                <th className="text-left py-2 pr-4">{t('name')}</th>
                <th className="text-left py-2 pr-4">{t('state')}</th>
                <th className="text-left py-2 pr-4">{t('node')}</th>
                <th className="text-left py-2">{t('memory')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {platform.guests.map((g) => (
                <tr key={`${g.node}-${g.vmid}`}>
                  <td className="py-2 pr-4 font-mono text-text-muted">{g.vmid}</td>
                  <td className="py-2 pr-4 text-text-primary">
                    {g.name || '—'} <span className="text-text-muted">{g.type}</span>
                  </td>
                  <td className="py-2 pr-4">
                    <span className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${g.status === 'running' ? 'bg-accent' : 'bg-text-muted'}`} />
                      <span className={g.status === 'running' ? 'text-text-primary' : 'text-text-muted'}>
                        {g.status === 'running' ? t('running') : t('stopped')}
                      </span>
                    </span>
                  </td>
                  <td className="py-2 pr-4 text-text-muted">{g.node || '—'}</td>
                  <td className="py-2 text-text-muted font-mono">
                    {bytes(g.mem)}{g.maxmem ? ` / ${bytes(g.maxmem)}` : ''}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
