'use client'

// The gateway whatever it runs (normal.gatewayBase): load, connections, traffic per interface and the tools found
// on it. Blocks of specific tools (nginx with its logs — GatewayCard) are shown below only when they exist.

import { useTranslations } from 'next-intl'
import { Router } from 'lucide-react'
import InfoHint from '@/components/InfoHint'
import DataStatus from '@/components/DataStatus'
import { useAggEntry } from '@/lib/useAggEntry'
import type { GatewayBase } from '@/lib/collect/collectors/gatewayBase'
import Stat from './Stat'

function rate(b: number): string {
  const u = ['B/s', 'kB/s', 'MB/s', 'GB/s']
  let i = 0
  while (b >= 1024 && i < u.length - 1) { b /= 1024; i++ }
  return `${b.toFixed(b >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}
function uptime(s: number): string {
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600)
  return d ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`
}

export default function GatewayOverview() {
  const t = useTranslations('dashboard.gwBase')
  const status = useAggEntry<GatewayBase | null>('normal.gatewayBase')
  const g = status.data
  if (!g) return status.loading ? null : <div className="bg-surface border border-border rounded-xl p-4 text-xs text-text-muted text-center">{t('none')}</div>
  const ct = g.conntrack ? g.conntrack.entries / g.conntrack.limit : null
  const maxIf = Math.max(1, ...g.ifaces.map(i => i.rxBps + i.txBps))
  const groups: [string, string[]][] = [['proxy', g.found.proxy], ['protection', g.found.protection], ['firewall', g.found.firewall], ['vpn', g.found.vpn]]

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <Router size={16} className="ic-network" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{g.name}</span>
        <InfoHint text={t('hint')} />
        <span className="ml-auto"><DataStatus status={status} compact /></span>
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <Stat label="CPU" value={g.cpuPct === null ? '—' : `${g.cpuPct.toFixed(1)}%`} tone={(g.cpuPct ?? 0) > 80 ? 'text-yellow-400' : 'text-text-primary'} />
            <Stat label={t('load')} value={g.load1 === null ? '—' : g.load1.toFixed(2)} />
            <Stat label={t('coresLabel')} value={g.cores ?? '—'} />
            <Stat label={t('conntrack')} value={ct === null ? '—' : `${(ct * 100).toFixed(1)}%`} tone={(ct ?? 0) > 0.7 ? 'text-yellow-400' : 'text-text-primary'} />
            <Stat label={t('conntrackN')} value={g.conntrack ? `${g.conntrack.entries.toLocaleString()} / ${g.conntrack.limit.toLocaleString()}` : '—'} />
            <Stat label={t('uptime')} value={g.uptimeSec ? uptime(g.uptimeSec) : '—'} />
          </div>
          <div className="space-y-1.5">
            {groups.map(([k, list]) => (
              <div key={k} className="flex items-center gap-2 text-body">
                <span className="text-text-muted w-24 shrink-0 text-xs">{t(`found.${k}`)}</span>
                {list.length
                  ? list.map(x => <span key={x} className="px-1.5 py-0.5 rounded border border-accent/30 bg-accent/5 text-accent font-mono text-xs">{x}</span>)
                  : <span className="text-text-muted/60 text-xs">{t('notFound')}</span>}
              </div>
            ))}
          </div>
        </div>
        <div className="lg:col-span-2 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-xs border-b border-border/60">
                <th className="text-center font-medium py-1.5 px-2">{t('iface')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('zone')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('in')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('out')}</th>
                <th className="py-1.5 px-2 w-1/3" />
              </tr>
            </thead>
            <tbody className="font-mono">
              {g.ifaces.map(i => (
                <tr key={i.device} className={`border-b border-border/30 ${i.up ? '' : 'opacity-50'}`}>
                  <td className="py-1.5 px-2 text-center text-text-primary">{i.device}</td>
                  <td className="py-1.5 px-2 text-center text-text-muted text-xs">{i.zone || '—'}</td>
                  <td className="py-1.5 px-2 text-center text-text-muted text-xs">{rate(i.rxBps)}</td>
                  <td className="py-1.5 px-2 text-center text-text-muted text-xs">{rate(i.txBps)}</td>
                  <td className="py-1.5 px-2">
                    <div className="h-1 rounded-full bg-background"><div className="h-1 rounded-full bg-accent/70" style={{ width: `${((i.rxBps + i.txBps) / maxIf) * 100}%` }} /></div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
