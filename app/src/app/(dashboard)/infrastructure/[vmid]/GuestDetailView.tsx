'use client'

// /infrastructure/{vmid} — everything about one container or VM: state, config, 24 h charts and its connections through the gateway
// ("where it goes" / "who comes to it": now and the volume over 24 h). Data — /api/infrastructure/guest/{vmid},
// refreshed every 15 s. Power controls — the same PowerActions as in the grid.

import { useNow } from '@/lib/useNow'
import InfoHint from '@/components/InfoHint'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'
import { useTranslations } from 'next-intl'
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { ArrowLeft, Box, Power, Monitor, ArrowUpRight, ArrowDownLeft, Archive, BellRing, Globe, Settings2 } from 'lucide-react'
import PowerActions from '@/components/infrastructure/PowerActions'
import GuestPowerButtons from '@/components/dashboard/GuestPowerButtons'
import { GrafanaLink } from '@/components/dashboard/SectionHeader'
import { useInventory } from '@/hooks/useInventory'
import { serviceName, setSitePorts } from '@/lib/ports'
import type { GuestDetail, GuestFlow } from '@/app/api/infrastructure/guest/[vmid]/route'
import { usePolling } from '@/lib/usePolling'

const VLAN_COLOR: Record<string, string> = { '10': 'var(--chart-2)', '20': 'var(--chart-4)', '30': 'var(--chart-3)', '40': 'rgb(var(--accent))', '99': 'rgb(var(--c-bad))' }

function fmtBytes(b: number | null, dec = 1): string {
  if (b === null || !Number.isFinite(b)) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0, v = b
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++ }
  return `${v >= 100 || i === 0 ? v.toFixed(0) : v.toFixed(dec)} ${u[i]}`
}
const fmtRate = (bps: number | null) => (bps === null ? '—' : `${fmtBytes(bps)}/s`)
function fmtUptime(sec: number): string {
  if (sec >= 86400) return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 60)}m`
}
const hhmm = (ts: number) => new Date(ts * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

function Card({ icon, title, right, children }: { icon?: ReactNode; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        {icon && <span className="text-text-muted text-xs">{icon}</span>}
        <span className="text-text-primary  text-sm font-medium">{title}</span>
        {right && <span className="ml-auto">{right}</span>}
      </div>
      {children}
    </div>
  )
}

function Meter({ label, value, ratio, color = 'bg-accent', children }: { label: string; value: string; ratio: number | null; color?: string; children?: ReactNode }) {
  const pct = ratio === null ? 0 : Math.min(100, Math.max(0, ratio * 100))
  const tone = pct >= 90 ? 'bg-red-400' : pct >= 75 ? 'bg-yellow-400' : color
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-baseline justify-between">
        <span className="text-text-muted text-xs">{label}</span>
        <span className="font-mono text-body text-text-primary">{value}</span>
      </div>
      <div className="h-1.5 rounded-full bg-background mt-2">
        <div className={`h-1.5 rounded-full ${tone} w-full origin-left transition-transform duration-300 `} style={{ transform: `scaleX(${Math.min(1, (pct) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
      </div>
      {children && <div className="mt-3">{children}</div>}
    </div>
  )
}

function Spark({ data, k, color, fmt }: { data: GuestDetail['history']; k: 'cpu' | 'mem' | 'rx' | 'tx'; color: string; fmt: (v: number) => string }) {
  return (
    <div className="h-24">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
          <defs>
            <linearGradient id={`g-${k}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.35} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="ts" hide />
          <YAxis hide domain={[0, 'auto']} />
          <Tooltip
            contentStyle={{ background: 'rgb(var(--surface))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 11 }}
            labelFormatter={v => hhmm(Number(v))}
            formatter={(v: number) => [fmt(v), '']}
          />
          <Area type="monotone" dataKey={k} stroke={color} strokeWidth={1.5} fill={`url(#g-${k})`} isAnimationActive={false} connectNulls />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}

type T = ReturnType<typeof useTranslations>
function peerLabel(f: GuestFlow, t: T): string {
  if (f.peer.kind === 'internet') return t('internet')
  if (f.peer.kind === 'gateway') return `${f.peer.name} (${t('gw')})`
  return f.peer.name
}
function portLabel(f: GuestFlow): string {
  if (f.proto === 'icmp') return 'ICMP'
  const svc = serviceName(f.dport, f.proto)
  return svc && svc !== '—' ? `${svc} :${f.dport}` : f.dport === 'high' ? `${f.proto} ›32767` : `${f.proto}/${f.dport}`
}

function FlowList({ rows, t, dir }: { rows: GuestFlow[]; t: T; dir: 'out' | 'in' }) {
  if (rows.length === 0) return <div className="text-xs text-text-muted py-4 text-center">{t('noFlows')}</div>
  const max = Math.max(1, ...rows.map(r => r.bytes24h))
  return (
    <div className="space-y-2">
      {rows.map((f, i) => {
        const c = f.peer.kind === 'internet' ? 'rgb(var(--c-warn))' : f.peer.vlan !== null ? (VLAN_COLOR[String(f.peer.vlan)] ?? 'rgb(var(--accent))') : 'rgb(var(--accent))'
        const live = f.nowBps > 8
        return (
          <div key={i}>
            <div className="flex items-baseline gap-2 text-body">
              <span className={`h-2 w-2 rounded-full shrink-0 ${live ? 'motion-safe:animate-pulse' : ''}`} style={{ background: c, opacity: live ? 1 : 0.4 }} />
              {f.peer.vmid
                ? <Link href={f.peer.href ?? `/infrastructure/${f.peer.vmid}`} className="text-text-primary hover:text-accent hover:underline truncate">{peerLabel(f, t)}</Link>
                : <span className="text-text-primary truncate">{peerLabel(f, t)}</span>}
              {f.peer.kind !== 'internet' && <span className="font-mono text-xs text-text-muted">{f.peer.id}</span>}
              <span className="font-mono text-body text-secondary whitespace-nowrap">{portLabel(f)}</span>
              <span className="ml-auto font-mono text-text-primary whitespace-nowrap">{fmtBytes(f.bytes24h)}</span>
              <span className={`font-mono text-body w-[70px] text-right whitespace-nowrap ${live ? 'text-accent' : 'text-text-muted'}`}>{live ? fmtRate(f.nowBps) : t('idle')}</span>
            </div>
            <div className="h-[3px] rounded-full bg-background mt-1 ml-4">
              <div className="h-[3px] rounded-full w-full origin-left transition-transform duration-300 " style={{ transform: `scaleX(${Math.min(1, ((f.bytes24h / max) * 100) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)', background: c, opacity: 0.8 }} />
            </div>
            <div className="ml-4 mt-0.5 text-xs text-text-muted font-mono">
              {dir === 'out'
                ? t('outDetail', { sent: fmtBytes(f.sentBytes24h), recv: fmtBytes(f.recvBytes24h) })
                : t('inDetail', { sent: fmtBytes(f.recvBytes24h), recv: fmtBytes(f.sentBytes24h) })}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** remote — a guest of an agent's Proxmox (/servers/<id>/guests/<vmid>): its data, its back link and its power
 *  buttons come from that server; what belongs to this installation only (backups, flows, Grafana) is left out. */
export interface RemoteGuest { serverId: string; serverName: string; mayControl: boolean }

export default function GuestDetailView({ vmid, remote }: { vmid: number; remote?: RemoteGuest }) {
  const t = useTranslations('infrastructure.guest')
  const inv = useInventory()
  setSitePorts(inv?.portNames)
  const blocked = remote ? [] : inv?.power.blockedVmids ?? []
  const api = remote ? `/api/servers/${encodeURIComponent(remote.serverId)}/guests/${vmid}` : `/api/infrastructure/guest/${vmid}`
  const back = remote ? `/servers/${encodeURIComponent(remote.serverId)}` : '/infrastructure'
  const [d, setD] = useState<GuestDetail | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const nowMs = useNow()

  usePolling(async (alive) => {
    try {
      const r = await fetch(api, { cache: 'no-store' })
      if (!r.ok) throw new Error(r.status === 404 ? 'notFound' : `HTTP ${r.status}`)
      const j = (await r.json()) as GuestDetail
      if (alive()) { setD(j); setErr(null) }
    } catch (e) {
      if (alive()) setErr(e instanceof Error ? e.message : String(e))
    }
  }, 15_000, [vmid, api])

  if (!d) {
    return (
      <div className="text-center py-20">
        <p className="text-text-muted text-xs">{err === 'notFound' ? t('notFound', { vmid }) : err ? `${t('error')}: ${err}` : t('loading')}</p>
        <Link href={back} className="text-accent text-body hover:underline mt-2 inline-block">← {t('back')}</Link>
      </div>
    )
  }

  const on = d.status === 'running'
  const isBlocked = blocked.includes(d.vmid)
  // Proxmox descriptions are often stored as HTML — show the text only
  const description = (d.config.description ?? '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
  const memRatio = d.live.mem !== null && d.live.maxmem ? d.live.mem / d.live.maxmem : null
  const diskRatio = d.live.disk !== null && d.live.maxdisk ? d.live.disk / d.live.maxdisk : null
  const last = d.history[d.history.length - 1]
  const cfgRows: [string, string][] = [
    [t('cfgCores'), d.config.cores !== null ? String(d.config.cores) : '—'],
    [t('cfgMemory'), d.config.memoryMb !== null ? `${d.config.memoryMb} MB${d.config.swapMb ? ` + ${d.config.swapMb} MB swap` : ''}` : '—'],
    [t('cfgDisk'), d.config.rootfs ?? '—'],
    [t('cfgNet'), d.config.net0 ?? '—'],
    [t('cfgOs'), d.config.ostype ?? '—'],
    [t('cfgOnboot'), d.config.onboot === null ? '—' : d.config.onboot ? t('yes') : t('no')],
    ...(d.config.unprivileged !== null ? [[t('cfgUnpriv'), d.config.unprivileged ? t('yes') : t('no')] as [string, string]] : []),
    ...(d.config.features ? [[t('cfgFeatures'), d.config.features] as [string, string]] : []),
  ]

  return (
    <div className="space-y-4">
      {/* header */}
      <div className="flex flex-wrap items-center gap-3">
        <Link href={back} className="text-text-muted hover:text-text-primary transition-colors text-xs" title={t('back')}><ArrowLeft size={16} /></Link>
        <span className="relative flex h-2.5 w-2.5">
          {on && <span className="absolute inline-flex h-full w-full rounded-full bg-accent opacity-60 animate-ping" style={{ animationDuration: '2.5s' }} />}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${on ? 'bg-accent' : 'bg-text-muted/40'}`} />
        </span>
        {d.type === 'lxc' ? <Box size={16} className="text-text-muted text-xs" /> : <Monitor size={16} className="text-text-muted text-xs" />}
        <h1 className="text-text-primary text-lg font-semibold">{d.name}</h1>
        <span className="font-mono text-xs text-text-muted">{d.type === 'lxc' ? 'CT' : 'VM'} {d.vmid}</span>
        <span className={`text-body px-2 py-0.5 rounded-sm border ${on ? 'text-accent border-accent/30 bg-accent/5' : 'text-text-muted border-border'}`}>{on ? t('running') : t('stopped')}</span>
        <span className="text-xs font-mono rounded-sm border px-1.5 py-0.5 text-text-muted border-border">{d.vlan ? `VLAN ${d.vlan}` : 'main'}</span>
        {d.ip && <span className="font-mono text-xs text-text-muted">{d.ip}</span>}
        {d.domain && <a href={`https://${d.domain}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-body text-accent hover:underline"><Globe size={12} />{d.domain}</a>}
      </div>

      {d.alerts.length > 0 && (
        <div className="rounded-xl border border-red-400/40 bg-red-400/5 p-3 space-y-1">
          {d.alerts.map((a, i) => (
            <div key={i} className="flex items-center gap-2 text-body">
              <BellRing size={12} className="text-red-400" />
              <span className="font-mono text-red-300">{a.name}</span>
              <span className="text-text-muted truncate text-xs">{a.summary}</span>
            </div>
          ))}
        </div>
      )}

      {/* now: CPU and RAM with a 24 h chart right under the number; disk, uptime and controls on the right */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        <Meter label="CPU" value={on && d.live.cpu !== null ? `${(d.live.cpu * 100).toFixed(1)}% · ${d.live.cpus ?? '?'} vCPU` : '—'} ratio={on ? d.live.cpu : null}>
          <div className="text-xs text-text-muted mb-1">{t('day')}</div>
          <Spark data={d.history} k="cpu" color="rgb(var(--accent))" fmt={v => `${(v * 100).toFixed(1)}%`} />
        </Meter>
        <Meter label="RAM" value={on && d.live.mem !== null ? `${fmtBytes(d.live.mem)} / ${fmtBytes(d.live.maxmem, 0)}` : '—'} ratio={on ? memRatio : null} color="bg-secondary">
          <div className="text-xs text-text-muted mb-1">{t('day')}</div>
          <Spark data={d.history} k="mem" color="rgb(var(--secondary))" fmt={v => `${(v * 100).toFixed(0)}%`} />
        </Meter>
        <div className="flex flex-col gap-3">
          <Meter label={t('disk')} value={d.live.disk !== null && d.live.maxdisk ? `${fmtBytes(d.live.disk)} / ${fmtBytes(d.live.maxdisk, 0)}` : '—'} ratio={diskRatio} color="bg-secondary" />
          <div className="flex-1 bg-surface border border-border rounded-xl p-4">
            <div className="text-text-muted text-xs">{t('uptime')}</div>
            <div className="font-mono text-xl text-text-primary mt-2">{on && d.live.uptime ? fmtUptime(d.live.uptime) : '—'}</div>
          </div>
        </div>
        <div className="bg-surface border border-border rounded-xl p-4 flex flex-col">
          <div className="flex items-center gap-2 mb-3">
            <Power size={14} className="text-text-muted text-xs" />
            <span className="text-text-primary  text-sm font-medium">{t('control')}</span>
            <span className={`ml-auto text-body px-2 py-0.5 rounded-sm border ${on ? 'text-accent border-accent/30 bg-accent/5' : 'text-text-muted border-border'}`}>{on ? t('running') : t('stopped')}</span>
          </div>
          {isBlocked
            ? <p className="text-xs text-text-muted leading-relaxed">{t('controlLocked')}</p>
            : remote ? (remote.mayControl ? <GuestPowerButtons serverId={remote.serverId} vmid={d.vmid} name={d.name} running={on} /> : <p className="text-xs text-text-muted">{t('controlLocked')}</p>)
            : <PowerActions labeled vmid={d.vmid} hostname={d.name} status={d.status} />}
          {remote ? <p className="mt-auto pt-3 text-xs text-text-muted">{t('onServer', { name: remote.serverName })}</p>
            : <div className="mt-auto pt-3 flex justify-end"><GrafanaLink dashboard="proxmox" /></div>}
        </div>
      </div>

      {/* connections — what a gateway's flow-exporter counted; a guest of another server only when its site has one */}
      {(!remote || d.flowsNote === 'ok') && <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card icon={<ArrowUpRight size={14} />} title={t('outTitle')} right={<span className="flex items-center gap-2 text-xs text-text-muted">{t('day')}<InfoHint align="right" text={d.flowsNote === 'no-ip' ? t('flowsNoIp') : t('flowsHint')} /></span>}>
          <FlowList rows={d.outbound} t={t} dir="out" />
        </Card>
        <Card icon={<ArrowDownLeft size={14} />} title={t('inTitle')} right={<span className="text-xs text-text-muted">{t('day')}</span>}>
          <FlowList rows={d.inbound} t={t} dir="in" />
        </Card>
      </div>}

      {/* network over 24 h */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Card title={`↓ ${t('netIn')} · ${t('day')}`} right={<span className="font-mono text-body text-text-primary">{fmtRate(last?.rx ?? null)}</span>}>
          <Spark data={d.history} k="rx" color="var(--chart-2)" fmt={v => fmtRate(v)} />
        </Card>
        <Card title={`↑ ${t('netOut')} · ${t('day')}`} right={<span className="font-mono text-body text-text-primary">{fmtRate(last?.tx ?? null)}</span>}>
          <Spark data={d.history} k="tx" color="var(--chart-4)" fmt={v => fmtRate(v)} />
        </Card>
      </div>

      {/* config + backup + probe */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <Card icon={<Settings2 size={14} />} title={t('config')}>
            <div className="grid grid-cols-1 gap-x-6 gap-y-1.5 md:grid-cols-2 text-body">
              {cfgRows.map(([k, v]) => (
                <div key={k} className="flex gap-3 min-w-0">
                  <span className="text-text-muted w-28 shrink-0 text-xs">{k}</span>
                  <span className="font-mono text-text-primary break-all">{v}</span>
                </div>
              ))}
            </div>
            {d.config.tags.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mt-3">
                {d.config.tags.map(tag => <span key={tag} className="text-xs font-mono text-text-muted bg-background/60 border border-border px-1.5 py-0.5 rounded-sm">{tag}</span>)}
              </div>
            )}
            {description && <p className="text-xs text-text-muted mt-3">{description}</p>}
          </Card>
        </div>
        <div className="space-y-4">
          {!remote && <Link href={`/backups?vmid=${vmid}`} title={t('backupOpen')} className="block rounded-xl transition-colors hover:ring-1 hover:ring-accent/40">
          <Card icon={<Archive size={14} />} title={t('backup')} right={<ArrowUpRight size={14} className="text-text-muted" />}>
            {d.backup ? (
              <div className="text-body space-y-1">
                <div className="font-mono text-text-primary">{new Date(d.backup.ctime * 1000).toLocaleString()}</div>
                <div className={`font-mono ${nowMs / 1000 - d.backup.ctime > 3 * 86400 ? 'text-yellow-400' : 'text-accent'}`}>
                  {t('backupAge', { v: fmtUptime(nowMs / 1000 - d.backup.ctime) })} · {fmtBytes(d.backup.size)}
                </div>
                <div className="text-text-muted text-xs">{t('backupCount', { n: d.backupCount })}</div>
              </div>
            ) : <div className="text-body text-yellow-400">{t('noBackup')}</div>}
          </Card>
          </Link>}
          {d.probe && (
            <Card icon={<Globe size={14} />} title={t('probe')}>
              <div className="text-body space-y-1 font-mono">
                <div className={d.probe.ok ? 'text-accent' : 'text-red-400'}>{d.probe.ok ? 'UP' : 'DOWN'}{d.probe.durationSec !== null ? ` · ${Math.round(d.probe.durationSec * 1000)} ms` : ''}{d.probe.httpStatus ? ` · HTTP ${d.probe.httpStatus}` : ''}</div>
                {d.probe.sslDaysLeft !== null && <div className="text-text-muted text-xs">SSL {d.probe.sslDaysLeft} d</div>}
                {d.probe.avail24h !== null && <div className="text-text-muted text-xs">{t('day')}: {(d.probe.avail24h * 100).toFixed(d.probe.avail24h === 1 ? 0 : 2)}%</div>}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}
