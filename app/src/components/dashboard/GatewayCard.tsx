'use client'

// Gateway — nginx (live values), 24 h logs from Loki (who visits, errors, firewall).
// fail2ban bans / jails — on Network (SecurityPanel). The slow.gateway collector. Details — Grafana "Gateway".

import InfoHint from '@/components/InfoHint'
import Stat from './Stat'
import { Shield, ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import type { GatewaySnapshot } from '@/lib/collect/collectors/monitoring'

// a framed box with a title — the same for the numbers on top and the lists below
function Panel({ title, children, className = '' }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`rounded-lg border border-border/60 bg-background/30 p-3 min-w-0 ${className}`}>
      <div className="text-text-primary mb-2 text-sm font-medium">{title}</div>
      {children}
    </div>
  )
}

const fmt = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : n.toLocaleString())

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <Panel title={title}><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">{children}</div></Panel>
}

// a subtitle inside the box
const Sub = ({ children }: { children: React.ReactNode }) => <div className="text-xs text-text-muted mb-1">{children}</div>

export default function GatewayCard() {
  const tu = useTranslations('ui')
  const t = useTranslations('dashboard.gateway')
  const status = useAggEntry<GatewaySnapshot>('slow.gateway')
  const g = status.data && 'last24h' in status.data ? status.data : null
  const d = g?.last24h
  const maxVhost = d ? Math.max(1, ...d.byVhost.map(v => v.requests)) : 1
  const vhosts = d ? d.byVhost.filter(v => v.vhost !== '?') : []
  const drops = d ? d.firewallDrops.reduce((n, f) => n + f.count, 0) : 0

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Shield size={16} className="ic-security" />
        <span className="text-text-primary truncate text-sm font-medium">{t('title')}</span>
        <InfoHint text={t('note')} />
        <span className="ml-auto flex items-center gap-3">
          <DataStatus status={status} compact />
        </span>
      </div>

      {!g || !d ? (
        <div className="text-xs text-text-muted py-6 text-center">{t('loading')}</div>
      ) : (
        <div className="space-y-4">
          {/* three groups: traffic · errors · clients and connections */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Group title={tu('dash.gwTraffic')}>
              <Stat label={t('reqps')} value={g.nginx.reqPerSec.toFixed(2)} tone={g.nginx.up ? 'text-accent' : 'text-red-400'} />
              <Stat label={t('requests24')} value={fmt(d.requests)} />
            </Group>
            <Group title={tu('dash.gwErrors')}>
              <Stat label="4xx" value={fmt(d.errors4xx)} tone={d.errors4xx > 0 ? 'text-yellow-400' : 'text-text-primary'} />
              <Stat label="5xx" value={fmt(d.errors5xx)} tone={d.errors5xx > 0 ? 'text-red-400' : 'text-text-primary'} />
            </Group>
            <Group title={tu('dash.gwClients')}>
              <Stat label={t('clients')} value={fmt(d.externalClients)} />
              <Stat label={t('conns')} value={String(g.nginx.activeConnections)} />
              <Stat
                label={t('conntrack')}
                value={g.conntrackRatio === null ? '—' : `${(g.conntrackRatio * 100).toFixed(1)}%`}
                tone={(g.conntrackRatio ?? 0) > 0.7 ? 'text-yellow-400' : 'text-text-primary'}
              />
            </Group>
          </div>

          {/* the lists as numbers, like the groups above; the lists themselves — under "Details" */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Group title={tu('dash.gwDomains')}>
              <Stat label={t('domainsN')} value={String(vhosts.length)} />
              <Stat label={t('topDomain')} value={vhosts[0] ? `${vhosts[0].vhost} · ${fmt(vhosts[0].requests)}` : '—'} />
            </Group>
            <Group title={tu('dash.gwWho')}>
              <Stat label={t('countriesN')} value={String(d.topCountries.length)} />
              <Stat label={t('topCountry')} value={d.topCountries[0] ? `${d.topCountries[0].country} · ${fmt(d.topCountries[0].requests)}` : '—'} />
            </Group>
            <Group title={tu('dash.gwProblems')}>
              <Stat label={t('errorPathsN')} value={String(d.topErrorPaths.length)} tone={d.topErrorPaths.length ? 'text-yellow-400' : 'text-text-primary'} />
              <Stat label={t('dropsN')} value={fmt(drops)} tone={drops ? 'text-yellow-400' : 'text-text-primary'} />
            </Group>
          </div>

          <details className="group">
            <summary className="cursor-pointer list-none text-xs text-text-muted hover:text-text-primary inline-flex items-center gap-1">
              <ChevronRight size={12} className="transition-transform group-open:rotate-90" /> {t('details')}
            </summary>
            <div className="mt-3">
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
              <Panel title={tu('dash.gwDomains')}>
                <Sub>{t('byVhost')}</Sub>
                <div className="space-y-1">
                  {d.byVhost.filter(v => v.vhost !== '?').slice(0, 6).map(v => (
                    <div key={v.vhost} className="text-body">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono text-text-primary truncate">{v.vhost}</span>
                        <span className="font-mono text-text-muted text-xs">{fmt(v.requests)}</span>
                      </div>
                      <div className="h-1 rounded-full bg-background mt-0.5">
                        <div className="h-1 rounded-full bg-accent/70" style={{ width: `${(v.requests / maxVhost) * 100}%` }} />
                      </div>
                    </div>
                  ))}
                </div>
              </Panel>
  
              <Panel title={tu('dash.gwWho')}>
                <Sub>{t('topClients')}</Sub>
                <table className="w-full text-xs">
                  <tbody>
                    {d.topClients.map(c => (
                      <tr key={c.ip} className="border-b border-border/30">
                        <td className="py-1 pr-2 font-mono text-text-primary truncate max-w-40" title={c.ip}>{c.ip}</td>
                        <td className="py-1 px-1 text-text-muted text-xs">{c.country}</td>
                        <td className="py-1 px-1 text-text-muted truncate max-w-32 text-xs" title={c.org}>{c.org}</td>
                        <td className="py-1 pl-1 text-right font-mono text-text-muted text-xs">{fmt(c.requests)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {d.topCountries.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {d.topCountries.map(c => (
                      <span key={c.country} className="text-xs font-mono bg-background/60 rounded-sm px-1.5 py-0.5 text-text-muted">
                        {c.country} {fmt(c.requests)}
                      </span>
                    ))}
                  </div>
                )}
              </Panel>
  
              <Panel title={tu('dash.gwProblems')}>
                <div>
                <Sub>{t('errorPaths')}</Sub>
                  {d.topErrorPaths.length === 0 ? (
                    <div className="text-xs text-text-muted">{t('noErrors')}</div>
                  ) : (
                    <div className="space-y-0.5">
                      {d.topErrorPaths.map(e => (
                        <div key={`${e.vhost}${e.path}${e.status}`} className="flex gap-2 text-body">
                          <span className={`font-mono ${e.status.startsWith('5') ? 'text-red-400' : 'text-yellow-400'}`}>{e.status}</span>
                          <span className="font-mono text-text-primary truncate" title={`${e.vhost}${e.path}`}>{e.path}</span>
                          <span className="ml-auto font-mono text-text-muted text-xs">{fmt(e.count)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {/* fail2ban (bans / jails) — on Network (SecurityPanel) */}
                <div className="mt-3">
                <Sub>{t('firewall')}</Sub>
                  {d.firewallDrops.length === 0 ? (
                    <div className="text-xs text-text-muted">{t('noDrops')}</div>
                  ) : (
                    d.firewallDrops.map(f => (
                      <div key={f.event} className="flex justify-between text-body font-mono">
                        <span className="text-text-muted text-xs">{f.event}</span>
                        <span className="text-text-primary">{fmt(f.count)}</span>
                      </div>
                    ))
                  )}
                </div>
              </Panel>
            </div>
            </div>
          </details>
        </div>
      )}
    </div>
  )
}
