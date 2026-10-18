'use client'

import { useInventory } from '@/hooks/useInventory'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import InfoHint from '@/components/InfoHint'
import { ResponsiveContainer, LineChart, Line, YAxis } from 'recharts'
import { Server, Cpu, Activity, Network, ArrowDown, ArrowUp, Clock } from 'lucide-react'

interface HostStatus {
  cpu: { model: string; sockets: number; coresPerSocket: number; threads: number; mhz: number }
  memory: { used: number; total: number; free: number }
  swap:   { used: number; total: number; free: number }
  rootfs: { used: number; total: number; avail: number }
  kernel: string
  pveVersion: string
  bootMode: string
  uptime: number
  loadavg: [number, number, number]
}

interface PromSample { ts: number; value: number }
interface NetResp { rx: PromSample[]; tx: PromSample[]; rxNow: number; txNow: number }

function formatBps(b: number): string {
  if (!b || b < 1) return '0 B/s'
  if (b < 1024) return `${b.toFixed(0)} B/s`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} kB/s`
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(2)} MB/s`
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} GB/s`
}

function formatUptime(sec: number): string {
  if (!sec) return '—'
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

// Load average is coloured relative to the thread count. > threads = red (overload).
function loadColor(load: number, threads: number): string {
  if (!threads) return 'text-text-primary'
  const ratio = load / threads
  if (ratio >= 1)   return 'text-red-400'
  if (ratio >= 0.7) return 'text-yellow-400'
  return 'text-accent'
}

function Sparkline({ data, color }: { data: PromSample[]; color: string }) {
  if (data.length === 0) {
    return <div className="w-full h-full flex items-center justify-end text-text-muted text-xs">—</div>
  }
  return (
    <ResponsiveContainer width="100%" height="100%">
      <LineChart data={data} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
        <YAxis hide domain={[0, 'auto']} />
        <Line
          type="monotone"
          dataKey="value"
          stroke={color}
          strokeWidth={1.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  )
}

export default function NodeCard() {
  const inv = useInventory()
  const nodeName = inv?.host.name ?? ''
  // the server's main network port — the first of rack[].metrics.nics
  const nic = inv?.rack?.find(r => r.metrics?.nics?.length)?.metrics?.nics?.[0] ?? 'uplink'
  const t = useTranslations('dashboard.node')
  const tu = useTranslations('ui')
  const cores = useAggEntry<{ cpu: number; pct: number }[]>('fast.cpuCores').data
  const coresList = Array.isArray(cores) ? cores : []
  const hostStatus = useAggEntry<HostStatus>('normal.hostStatus')
  const netStatus  = useAggEntry<NetResp>('normal.netIo')
  const host = hostStatus.data
  const net  = netStatus.data
  const loading = hostStatus.loading && netStatus.loading

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4 h-32 flex items-center justify-center">
        <span className="text-text-muted text-xs">{t('loading')}</span>
      </div>
    )
  }

  if (!host) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <Server size={16} className="ic-compute" />
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        </div>
        <div className="text-xs text-text-muted py-4 text-center">
          {t('unavailable')}
        </div>
      </div>
    )
  }

  const [l1, l5, l15] = host.loadavg
  const coreAvg = coresList.length ? coresList.reduce((a, c) => a + c.pct, 0) / coresList.length : 0
  const coreTone = (p: number) => (p >= 85 ? 'bg-red-400' : p >= 60 ? 'bg-yellow-400' : 'bg-accent')

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      {/* header and node passport in one line */}
      <div className="flex items-center gap-2 mb-1.5">
        <Server size={16} className="ic-compute" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {t('title')} · {nodeName}
        </span>
        <InfoHint text={tu('hint.node')} />
        <span className="text-text-muted text-xs ml-auto flex items-center gap-1 whitespace-nowrap">
          <Clock size={11} /> {t('up')} {formatUptime(host.uptime)}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-xs text-text-muted mb-3">
        <span className="flex items-center gap-1.5 min-w-0"><Cpu size={12} className="shrink-0" /><span className="text-text-primary truncate">{host.cpu.model}</span></span>
        <span>{t('threads')} <span className="font-mono text-text-primary">{host.cpu.threads}</span> ({host.cpu.sockets}×{host.cpu.coresPerSocket}c)</span>
        <span>{t('freq')} <span className="font-mono text-text-primary">{host.cpu.mhz} MHz</span></span>
        <span>{t('kernel')} <span className="font-mono text-text-primary">{host.kernel}</span></span>
        <span>{t('pve')} <span className="font-mono text-text-primary">{host.pveVersion || '—'}</span></span>
      </div>

      <div className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-3">
        {/* Load average */}
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Activity size={12} className="text-text-muted text-xs" />
            <span className="text-text-muted text-xs">{t('loadAverage')}</span>
            <span className="text-text-muted text-xs ml-auto truncate">{t('relativeToThreads', { threads: host.cpu.threads })}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {[{ label: '1m', val: l1 }, { label: '5m', val: l5 }, { label: '15m', val: l15 }].map(({ label, val }) => (
              <div key={label} className="rounded-lg border border-border/60 bg-background/30 px-3 py-1.5 flex items-baseline justify-between">
                <span className="text-text-muted text-xs">{label}</span>
                <span className={`font-mono text-body ${loadColor(val, host.cpu.threads)}`}>{val.toFixed(2)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* per-thread load — bars, like in btop */}
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Cpu size={12} className="text-text-muted text-xs" />
            <span className="text-text-muted text-xs">{t('cores')}</span>
            {coresList.length > 0 && <span className="text-text-muted text-xs ml-auto font-mono">{t('coresAvg', { v: coreAvg.toFixed(0) })}</span>}
          </div>
          {coresList.length === 0 ? <div className="h-9 flex items-center text-xs text-text-muted">—</div> : (
            <div className="flex items-end gap-[3px] h-9">
              {coresList.map(c => (
                <div key={c.cpu} title={t('coreTip', { n: c.cpu, v: c.pct.toFixed(0) })} className="flex-1 h-full bg-background rounded-sm flex items-end overflow-hidden">
                  <div className={`w-full rounded-sm h-full origin-bottom transition-transform duration-300 ${coreTone(c.pct)}`} style={{ transform: `scaleY(${Math.min(1, (Math.max(4, c.pct)) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* network: receive and transmit on the main interface */}
        <div className="min-w-0">
          <div className="flex items-center gap-2 mb-1.5">
            <Network size={12} className="text-text-muted text-xs" />
            <span className="text-text-muted text-xs">{t('networkNic', { nic })}</span>
            <span className="text-text-muted text-xs ml-auto">{t('oneHourRate')}</span>
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className="text-accent flex items-center gap-1 text-body w-10 shrink-0"><ArrowDown size={11} /> RX</span>
              <span className="font-mono text-body w-20 shrink-0 text-text-primary">{formatBps(net?.rxNow ?? 0)}</span>
              <div className="flex-1 h-4 min-w-0"><Sparkline data={net?.rx ?? []} color="rgb(var(--accent))" /></div>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-secondary flex items-center gap-1 text-body w-10 shrink-0"><ArrowUp size={11} /> TX</span>
              <span className="font-mono text-body w-20 shrink-0 text-text-primary">{formatBps(net?.txNow ?? 0)}</span>
              <div className="flex-1 h-4 min-w-0"><Sparkline data={net?.tx ?? []} color="rgb(var(--secondary))" /></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
