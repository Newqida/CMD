'use client'

// Availability · blackbox — Prometheus probes (ICMP / TCP / HTTPS / health). The normal.probes collector.
// Probes run from inside the network (through the internal DNS), Cloudflare is not involved.

import InfoHint from '@/components/InfoHint'
import { Radar } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import type { ProbesSnapshot } from '@/lib/collect/collectors/monitoring'
import type { Inventory } from '@/lib/inventory'
import { useInventory } from '@/hooks/useInventory'
import { rackTemplate } from '@/lib/devices'

type Probe = ProbesSnapshot['probes'][number]

// The kind of check, from the blackbox job and the target: ICMP, TCP :443, HTTPS…
function kind(p: Probe, t: (k: string) => string): string {
  const job = p.job.replace(/^blackbox-/, '')
  if (job === 'icmp') return 'ICMP'
  if (job === 'tcp') return `TCP :${p.target.split(':').pop()}`
  if (job === 'internal-https') return t('kindLocal')
  if (job === 'agg-health') return 'health'
  return 'HTTPS'
}

// host part of a target: "https://a.b:8443/x" → "a.b"
const hostOf = (target: string) => target.replace(/^[a-z]+:\/\//, '').replace(/[:/].*$/, '')
const portOf = (target: string) => Number(target.replace(/^[a-z]+:\/\//, '').split('/')[0].split(':')[1]) || null
const isIp = (h: string) => /^\d+\.\d+\.\d+\.\d+$/.test(h)

interface Group { key: string; label: string; order: number; probes: Probe[] }

// Every probe goes to "what it checks": a public site (by domain or by its backend address and port),
// the gateway, the server, a network device or a CT/VM. Inside a group local addresses come first, domains after.
function groupProbes(probes: Probe[], inv: Inventory | null, t: (k: string) => string): Group[] {
  const groups = new Map<string, Group>()
  const add = (key: string, label: string, order: number, p: Probe) => {
    const g = groups.get(key) ?? { key, label, order, probes: [] }
    g.probes.push(p)
    groups.set(key, g)
  }
  const services = inv?.services ?? []
  const nodes = inv?.nodes ?? []
  const hostIp = inv?.host?.ip ?? ''
  const server = rackTemplate(inv?.rack, 'server')?.title
    ?? inv?.devices?.find(d => d.kind === 'server')?.name ?? inv?.host?.name ?? t('server')
  const gwIps = new Set([...(inv?.gateway?.ips ?? []), ...nodes.filter(n => n.vmid === inv?.gateway?.vmid).map(n => n.ip)])
  const ipOfVmid = (vmid: number) => nodes.find(n => n.vmid === vmid)?.ip

  for (const p of probes) {
    const host = hostOf(p.target), port = portOf(p.target)
    // 1. a public site by domain
    const byDomain = services.find(s => s.domain === host)
    if (byDomain) { add(`svc:${byDomain.domain}`, byDomain.title || byDomain.domain, 3, p); continue }
    if (isIp(host)) {
      // 2. the backend of a public site: its address and port
      const backend = port ? services.find(s => {
        const b = s.backend as { kind: string; vmid?: number; port?: number }
        const ip = b.kind === 'guest' && b.vmid ? ipOfVmid(b.vmid) : b.kind === 'host' ? hostIp : undefined
        return ip === host && b.port === port
      }) : undefined
      if (backend) { add(`svc:${backend.domain}`, backend.title || backend.domain, 3, p); continue }
      if (gwIps.has(host)) { add('gw', t('gateway'), 1, p); continue }
      if (host === hostIp) { add('server', server, 2, p); continue }
      const dev = inv?.devices?.find(d => d.ip === host)
      if (dev) { add(`dev:${dev.name}`, dev.name, 0, p); continue }
      const node = nodes.find(n => n.ip === host)
      if (node) { add(`node:${node.vmid}`, node.name, 4, p); continue }
    }
    add(`other:${host}`, host, 5, p)
  }
  const local = (p: Probe) => (isIp(hostOf(p.target)) ? 0 : 1)
  for (const g of Array.from(groups.values())) {
    g.probes.sort((a, b) => local(a) - local(b) || a.target.localeCompare(b.target))
  }
  return Array.from(groups.values()).sort((a, b) => a.order - b.order || a.label.localeCompare(b.label))
}

function ms(sec: number | null): string {
  if (sec === null) return '—'
  return sec < 1 ? `${Math.round(sec * 1000)} ms` : `${sec.toFixed(1)} s`
}

export default function AvailabilityCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.availability')
  const inv = useInventory()
  const status = useAggEntry<ProbesSnapshot>('normal.probes')
  const data = status.data && 'probes' in status.data ? status.data : null
  const groups = data ? groupProbes(data.probes, inv, t) : []

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Radar size={16} className="ic-network" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <InfoHint text={tuH('hint.avail')} />
        <span className="ml-auto flex items-center gap-3">
          <DataStatus status={status} compact />
        </span>
      </div>

      {!data ? (
        <div className="text-xs text-text-muted py-6 text-center">{t('loading')}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-text-muted text-xs border-b border-border/60">
                <th className="text-left font-medium py-1.5 pr-2">{t('what')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('target')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('check')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('time')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('ssl')}</th>
                <th className="text-center font-medium py-1.5 px-2">{t('day')}</th>
              </tr>
            </thead>
            {groups.map(g => (
              <tbody key={g.key} className="border-b border-border/60 last:border-0">
                {g.probes.map((p, i) => (
                  <tr key={`${p.job}|${p.target}`} className={i > 0 ? 'border-t border-border/20' : ''}>
                    <td className="py-1.5 pr-2 align-top whitespace-nowrap">
                      <span className={i === 0 ? 'text-text-primary font-medium' : 'text-text-muted'}>{g.label}</span>
                    </td>
                    <td className="py-1.5 px-2">
                      <div className="flex items-center justify-center gap-2 min-w-0">
                        <span className={`h-2 w-2 shrink-0 rounded-full ${p.ok ? 'bg-accent' : 'bg-red-400'}`} />
                        <span className={`font-mono truncate ${isIp(hostOf(p.target)) ? 'text-text-muted' : 'text-text-primary'}`} title={p.target}>
                          {p.target.replace(/^https?:\/\//, '')}
                        </span>
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-center text-text-muted whitespace-nowrap text-xs">
                      {kind(p, t)}{p.httpStatus ? ` · ${p.httpStatus}` : ''}
                    </td>
                    <td className="py-1.5 px-2 text-center font-mono text-text-muted text-xs">{ms(p.durationSec)}</td>
                    <td className={`py-1.5 px-2 text-center font-mono ${
                      p.sslDaysLeft === null ? 'text-text-muted/50' : p.sslDaysLeft < 7 ? 'text-red-400' : p.sslDaysLeft < 21 ? 'text-yellow-400' : 'text-text-muted'
                    }`}>
                      {p.sslDaysLeft === null ? '—' : t('sslDays', { d: p.sslDaysLeft })}
                    </td>
                    <td className={`py-1.5 px-2 text-center font-mono ${
                      p.avail24h === null ? 'text-text-muted/50' : p.avail24h < 0.99 ? 'text-red-400' : p.avail24h < 0.999 ? 'text-yellow-400' : 'text-accent'
                    }`}>
                      {p.avail24h === null ? '—' : `${(p.avail24h * 100).toFixed(p.avail24h === 1 ? 0 : 2)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
    </div>
  )
}
