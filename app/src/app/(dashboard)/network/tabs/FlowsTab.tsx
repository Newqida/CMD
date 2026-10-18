'use client'

// Network → Flows: "who → whom → which port" through the gateway.
//   1) flow diagram: initiators on the left, receivers (service:port) on the right, ribbon = flow, width ~ traffic;
//   2) connection table;  3) traffic per gateway network;  4) security (fail2ban + firewall).
// Data: normal.flows (flow-exporter on the gateway, conntrack), normal.netlinks, slow.security.
// Only traffic through the gateway is visible — traffic inside one VLAN does not show up here.

import { useMemo, useState } from 'react'
import { ArrowRight, Waypoints, Activity } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import SecurityPanel from '../SecurityPanel'
import ScaleToFit from '@/components/ScaleToFit'
import { serviceName, setSitePorts } from '@/lib/ports'
import { useInventory, useModules } from '@/hooks/useInventory'
import type { FlowsSnapshot, Flow, Endpoint } from '@/lib/collect/collectors/flows'
import type { NetLinksSnapshot } from '@/lib/collect/collectors/network'

const MONO = { fontFamily: 'var(--font-jetbrains), monospace' }
const VLAN_COLOR: Record<string, string> = { '10': 'var(--chart-2)', '20': 'var(--chart-4)', '30': 'var(--chart-3)', '40': 'rgb(var(--c-ok))', '99': 'rgb(var(--c-bad))' }
// zone colour: LAN — accent, VLANs — chart colours by number
// load colour of a network's rate: up to 1 MB/s — green, up to 50 MB/s — yellow, above — red
// (the zone colour itself only marks which network it is — the square next to the name)
const loadColor = (bps: number) => `rgb(var(${bps < 1000 * 1024 ? '--c-ok' : bps < 50_000 * 1024 ? '--c-warn' : '--c-bad'}))`
const zoneColor = (zone: string) => zone === 'lan' ? 'rgb(var(--accent))' : /^vlan(\d+)$/.test(zone) ? `var(--chart-${(Number(zone.slice(4)) % 8) + 1})` : 'rgb(var(--text-muted))'

function fmtRate(bps: number): string {
  if (!Number.isFinite(bps) || bps < 1) return '0'
  const units = ['B/s', 'kB/s', 'MB/s', 'GB/s']
  let v = bps, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return `${v < 10 ? v.toFixed(1) : v.toFixed(0)} ${units[i]}`
}

function colorOf(e: Endpoint | undefined): string {
  if (!e) return 'rgb(var(--text-muted))'
  if (e.kind === 'internet') return 'rgb(var(--c-warn))'
  if (e.kind === 'zerotier') return 'var(--chart-8)'
  if (e.vlan !== null) return VLAN_COLOR[String(e.vlan)] ?? 'rgb(var(--accent))'
  return 'rgb(var(--accent))'
}

type T = ReturnType<typeof useTranslations>
function nameOf(e: Endpoint | undefined, id: string, t: T): string {
  if (!e) return id
  if (e.kind === 'internet') return t('internet')
  if (e.kind === 'gateway') return `${e.name} (${t('gw')})`
  return e.name
}
const portText = (f: Pick<Flow, 'dport' | 'proto'>) => {
  const svc = serviceName(f.dport, f.proto)
  if (f.proto === 'icmp') return 'ICMP'
  return svc && svc !== '—' ? `${svc} :${f.dport}` : f.dport === 'high' ? `${f.proto} ›32767` : `${f.proto}/${f.dport}`
}

// ── diagram: bipartite, ribbons are cubic curves ──
function FlowDiagram({ data, t }: { data: FlowsSnapshot; t: T }) {
  const [hot, setHot] = useState<number | null>(null)
  const flows = useMemo(() => data.flows.filter(f => f.outBps + f.inBps > 8).slice(0, 16), [data.flows])

  const layout = useMemo(() => {
    const srcIds: string[] = []
    const dstIds: string[] = []
    for (const f of flows) {
      if (!srcIds.includes(f.src)) srcIds.push(f.src)
      const dk = `${f.dst}|${f.dport}|${f.proto}`
      if (!dstIds.includes(dk)) dstIds.push(dk)
    }
    const rows = Math.max(srcIds.length, dstIds.length, 1)
    // 48 px per row: a label has two lines (name + address or port) and must not touch the next one
    const H = Math.max(220, rows * 48 + 20)
    const y = (i: number, n: number) => (n === 1 ? H / 2 : 22 + (i * (H - 44)) / (n - 1))
    const max = Math.max(1, ...flows.map(f => f.outBps + f.inBps))
    return { srcIds, dstIds, H, y, max }
  }, [flows])

  if (flows.length === 0) return <div className="text-body text-text-muted py-10 text-center">{t('noFlows')}</div>
  const { srcIds, dstIds, H, y, max } = layout
  const X1 = 30, X2 = 70 // % of width: left and right edge of the ribbons

  return (
    <div className="relative w-full" style={{ height: H }}>
      {/* contain: paint keeps the per-frame repaint of the moving dashes inside the diagram */}
      <svg className="absolute inset-0 w-full h-full" style={{ contain: 'paint' }} viewBox={`0 0 100 ${H}`} preserveAspectRatio="none">
        {flows.map((f, i) => {
          const y1 = y(srcIds.indexOf(f.src), srcIds.length)
          const y2 = y(dstIds.indexOf(`${f.dst}|${f.dport}|${f.proto}`), dstIds.length)
          const bps = f.outBps + f.inBps
          const w = 1.2 + 7 * Math.sqrt(bps / max)
          const c = colorOf(data.endpoints[f.src])
          const d = `M ${X1} ${y1} C ${(X1 + X2) / 2} ${y1}, ${(X1 + X2) / 2} ${y2}, ${X2} ${y2}`
          const dim = hot !== null && hot !== i
          return (
            <g key={i} opacity={dim ? 0.12 : 1} style={{ transition: 'opacity 200ms' }}>
              <path d={d} fill="none" stroke={c} strokeOpacity={0.22} strokeWidth={w} vectorEffect="non-scaling-stroke" strokeLinecap="round" />
              <path d={d} fill="none" stroke={c} strokeWidth={Math.max(1, w * 0.35)} vectorEffect="non-scaling-stroke"
                strokeDasharray="5 9" className={i < MOVING_FLOWS || hot === i ? 'flow-dash' : undefined} style={{ animationDuration: `${Math.max(0.5, 2.4 - 1.8 * Math.sqrt(bps / max)).toFixed(2)}s` }} />
              <path d={d} fill="none" stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" style={{ cursor: 'default' }}
                onMouseEnter={() => setHot(i)} onMouseLeave={() => setHot(null)} />
            </g>
          )
        })}
      </svg>

      {srcIds.map((id, i) => {
        const e = data.endpoints[id]
        const lit = hot === null || flows[hot]?.src === id
        const total = flows.filter(f => f.src === id).reduce((s, f) => s + f.outBps + f.inBps, 0)
        return (
          <div key={id} className="absolute flex items-center justify-end gap-2 pr-2 transition-opacity duration-200"
            style={{ left: 0, width: `${X1}%`, top: y(i, srcIds.length), transform: 'translateY(-50%)', opacity: lit ? 1 : 0.3 }}>
            <div className="text-right min-w-0">
              <div className="text-body text-text-primary truncate">
                {e?.vmid ? <a href={`/infrastructure/${e.vmid}`} className="hover:underline">{nameOf(e, id, t)}</a> : nameOf(e, id, t)}
              </div>
              <div className="text-xs leading-4 text-text-muted tabular-nums" style={MONO}>{e?.kind === 'internet' ? '' : `${id} · `}{fmtRate(total)}</div>
            </div>
            <span className="h-3 w-3 rounded-full shrink-0" style={{ background: colorOf(e), boxShadow: `0 0 8px ${colorOf(e)}` }} />
          </div>
        )
      })}

      {dstIds.map((dk, i) => {
        const [id, dport, proto] = dk.split('|')
        const e = data.endpoints[id]
        const lit = hot === null || `${flows[hot]?.dst}|${flows[hot]?.dport}|${flows[hot]?.proto}` === dk
        return (
          <div key={dk} className="absolute flex items-center gap-2 pl-2 transition-opacity duration-200"
            style={{ left: `${X2}%`, width: `${100 - X2}%`, top: y(i, dstIds.length), transform: 'translateY(-50%)', opacity: lit ? 1 : 0.3 }}>
            <span className="h-3 w-3 rounded-sm shrink-0" style={{ background: colorOf(e), boxShadow: `0 0 8px ${colorOf(e)}` }} />
            <div className="min-w-0">
              <div className="text-body text-text-primary truncate">
                {e?.vmid ? <a href={`/infrastructure/${e.vmid}`} className="hover:underline">{nameOf(e, id, t)}</a> : nameOf(e, id, t)}
              </div>
              <div className="text-xs leading-4 tabular-nums truncate" style={{ ...MONO, color: 'var(--lg-primary-dim)' }}>{portText({ dport, proto })}</div>
            </div>
          </div>
        )
      })}

      {hot !== null && flows[hot] && (
        <div className="absolute left-1/2 -translate-x-1/2 top-1 glass-card rounded-lg px-3 py-1.5 text-body pointer-events-none whitespace-nowrap" style={MONO}>
          <span className="text-text-primary">{nameOf(data.endpoints[flows[hot].src], flows[hot].src, t)}</span>
          <span className="text-text-muted"> → </span>
          <span className="text-text-primary">{nameOf(data.endpoints[flows[hot].dst], flows[hot].dst, t)}</span>
          <span style={{ color: 'var(--lg-primary-dim)' }}> · {portText(flows[hot])}</span>
          <span className="text-text-muted"> · ↑{fmtRate(flows[hot].outBps)} ↓{fmtRate(flows[hot].inBps)} · {flows[hot].conns} {t('connsShort')}</span>
        </div>
      )}

      <style jsx>{`
        .flow-dash { animation: flow-dash 1.4s linear infinite; }
        @keyframes flow-dash { to { stroke-dashoffset: -28; } }
        @media (prefers-reduced-motion: reduce) { .flow-dash { animation: none; } }
      `}</style>
    </div>
  )
}

function Kpi({ label, value, tone }: { label: string; value: string; tone?: string }) {
  return (
    <div className="rounded-xl px-4 py-3" style={{ background: 'rgb(var(--hover) / 0.03)', border: '1px solid rgb(var(--hover) / 0.07)' }}>
      <div className="lg-mono text-body">{label}</div>
      <div className="text-2xl mt-1 tabular-nums" style={{ ...MONO, color: tone ?? 'var(--lg-primary-dim)' }}>{value}</div>
    </div>
  )
}

// strong ease-out for UI changes (Emil Kowalski's animation standards)
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)'
// how many of the busiest flows have moving dashes (flows are sorted by traffic); the hovered one always moves
const MOVING_FLOWS = 5

export default function FlowsTab() {
  const t = useTranslations('network.flows')
  setSitePorts(useInventory()?.portNames)
  const mod = useModules()
  const tz = useTranslations('network.zones')
  const vlans = useInventory()?.vlans ?? []
  // zone label: LAN, "VLAN N · name from the inventory" or as is
  const zoneLabel = (zone: string) => {
    if (zone === 'lan') return tz('lan')
    const m = /^vlan(\d+)$/.exec(zone)
    if (!m) return zone
    const name = vlans.find(v => v.id === Number(m[1]))?.name
    return name ? `${tz('vlan', { n: m[1] })} · ${name}` : tz('vlan', { n: m[1] })
  }
  const status = useAggEntry<FlowsSnapshot>('normal.flows')
  const data = status.data && 'flows' in status.data ? status.data : null
  const links = useAggEntry<NetLinksSnapshot>('normal.netlinks').data
  const zones = links && 'zones' in links ? links.zones.filter(z => z.rxBps + z.txBps > 512) : []
  const zoneMax = Math.max(1, ...zones.flatMap(z => [z.rxBps, z.txBps]))

  return (
    <div className="space-y-5">
      {mod('flows') && <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={t('through')} value={data ? fmtRate(data.totalBps) : '—'} />
        <Kpi label={t('activeFlows')} value={data ? String(data.flows.length) : '—'} />
        <Kpi label={t('conntrack')} value={data?.conntrackEntries != null ? data.conntrackEntries.toLocaleString() : '—'} tone="rgb(var(--text-primary))" />
        <Kpi label={t('collector')} value={data ? (data.up ? 'OK' : 'DOWN') : '—'} tone={data && !data.up ? 'rgb(var(--c-bad))' : 'var(--lg-tertiary)'} />
      </div>}

      {/* 1. diagram */}
      {mod('flows') && <section className="glass-card rounded-2xl p-5">
        <div className="flex items-center gap-3 mb-2">
          <Waypoints size={15} style={{ color: 'var(--lg-primary-dim)' }} />
          <h3 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('diagramTitle')}</h3>
          <span className="ml-auto"><DataStatus status={status} compact /></span>
        </div>
        {!data ? <div className="text-body text-text-muted py-10 text-center">{t('loading')}</div> : <ScaleToFit width={980} minScale={0.55}><FlowDiagram data={data} t={t} /></ScaleToFit>}
      </section>}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        {/* 2. connection table */}
        {mod('flows') && <section className="glass-card rounded-2xl p-5 xl:col-span-2">
          <div className="flex items-center gap-3 mb-3">
            <Activity size={15} style={{ color: 'var(--lg-primary-dim)' }} />
            <h3 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('tableTitle')}</h3>
          </div>
          {!data ? <div className="text-body text-text-muted py-6 text-center">{t('loading')}</div> : (
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0" style={{ background: 'rgba(22,27,34,0.95)' }}>
                  <tr className="lg-mono text-xs text-left">
                    <th className="font-normal pb-2 pr-2">{t('from')}</th>
                    <th className="font-normal pb-2 px-1" />
                    <th className="font-normal pb-2 px-2">{t('to')}</th>
                    <th className="font-normal pb-2 px-2">{t('service')}</th>
                    <th className="font-normal pb-2 px-2 text-right">↑ {t('sent')}</th>
                    <th className="font-normal pb-2 px-2 text-right">↓ {t('received')}</th>
                    <th className="font-normal pb-2 pl-2 text-right">{t('conns')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.flows.slice(0, 40).map((f, i) => {
                    const s = data.endpoints[f.src], d = data.endpoints[f.dst]
                    return (
                      <tr key={i} className="hover:bg-hover/[0.03] transition-colors" style={{ borderTop: '1px solid rgb(var(--hover) / 0.05)' }}>
                        <td className="py-1.5 pr-2">
                          <span className="inline-block h-2 w-2 rounded-full mr-1.5" style={{ background: colorOf(s) }} />
                          {s?.vmid ? <a href={`/infrastructure/${s.vmid}`} className="text-text-primary hover:underline">{nameOf(s, f.src, t)}</a> : <span className="text-text-primary">{nameOf(s, f.src, t)}</span>}
                        </td>
                        <td className="py-1.5 px-1 text-text-muted/70"><ArrowRight size={11} /></td>
                        <td className="py-1.5 px-2">
                          <span className="inline-block h-2 w-2 rounded-sm mr-1.5" style={{ background: colorOf(d) }} />
                          {d?.vmid ? <a href={`/infrastructure/${d.vmid}`} className="text-text-primary hover:underline">{nameOf(d, f.dst, t)}</a> : <span className="text-text-primary">{nameOf(d, f.dst, t)}</span>}
                        </td>
                        <td className="py-1.5 px-2 whitespace-nowrap" style={{ ...MONO, color: 'var(--lg-primary-dim)' }}>{portText(f)}</td>
                        <td className="py-1.5 px-2 text-right tabular-nums text-text-primary/80 whitespace-nowrap" style={MONO}>{fmtRate(f.outBps)}</td>
                        <td className="py-1.5 px-2 text-right tabular-nums text-text-primary/80 whitespace-nowrap" style={MONO}>{fmtRate(f.inBps)}</td>
                        <td className="py-1.5 pl-2 text-right tabular-nums text-text-muted" style={MONO}>{f.conns}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>}

        {/* 3. per gateway network */}
        {mod('gateway') && <section className="glass-card rounded-2xl p-5">
          <h3 className="text-text-primary mb-3 text-sm font-medium uppercase tracking-wide">{t('zonesTitle')}</h3>
          {zones.length === 0 ? <div className="text-body text-text-muted">{t('loading')}</div> : (
            <div className="space-y-3">
              {zones.map(z => {
                const c = zoneColor(z.zone)
                const frac = (v: number) => Math.min(1, v / zoneMax).toFixed(3)
                return (
                  <div key={z.zone}>
                    <div className="flex items-baseline gap-2 text-body">
                      <span className="h-2 w-2 rounded-sm" style={{ background: c }} />
                      <span className="text-text-primary">{zoneLabel(z.zone)}</span>
                      <span className="text-text-muted/70" style={MONO}>{z.device}</span>
                      <span className="ml-auto tabular-nums" style={MONO}>
                        <span style={{ color: loadColor(z.rxBps) }}>↓{fmtRate(z.rxBps)}</span> <span style={{ color: loadColor(z.txBps) }}>↑{fmtRate(z.txBps)}</span>
                      </span>
                    </div>
                    <div className="mt-1 space-y-[3px]">
                      <div className="h-[4px] rounded-full overflow-hidden" style={{ background: 'rgb(var(--hover) / 0.05)' }}>
                        <div className="h-full w-full rounded-full origin-left transition-transform duration-300" style={{ transform: `scaleX(${frac(z.rxBps)})`, transitionTimingFunction: EASE_OUT, backgroundColor: loadColor(z.rxBps) }} />
                      </div>
                      <div className="h-[4px] rounded-full overflow-hidden" style={{ background: 'rgb(var(--hover) / 0.05)' }}>
                        <div className="h-full w-full rounded-full origin-left transition-transform duration-300" style={{ transform: `scaleX(${frac(z.txBps)})`, transitionTimingFunction: EASE_OUT, backgroundColor: loadColor(z.txBps), opacity: 0.55 }} />
                      </div>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>}
      </div>

      {/* 4. security */}
      {mod('security') && <SecurityPanel />}
    </div>
  )
}
