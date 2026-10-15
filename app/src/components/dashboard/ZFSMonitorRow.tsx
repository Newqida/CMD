'use client'

import { useTranslations } from 'next-intl'
import Stat from './Stat'
import { useAggEntry } from '@/lib/useAggEntry'
import {
  Brain, Layers, Database, ArrowDownToLine, ArrowUpFromLine, AlertTriangle,
} from 'lucide-react'

interface ZFSData {
  arc: {
    size: number
    cMax: number
    metadataSize: number
    dataSize: number
    hitRate5m: number
    hitRateLife: number
  }
  l2arc: {
    size: number
    asize: number
    hitRate5m: number
    hitRateLife: number
    readBytesRate: number
    writeBytesRate: number
  }
  pool: {
    state: number
    readBytesRate: number
    writeBytesRate: number
    readIOPS: number
    writeIOPS: number
  }
}

function formatBytes(bytes: number): string {
  if (!bytes || !Number.isFinite(bytes)) return '0 B'
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${gb.toFixed(1)} GB`
  const mb = bytes / 1024 ** 2
  if (mb >= 1) return `${mb.toFixed(0)} MB`
  return `${(bytes / 1024).toFixed(0)} KB`
}
function formatBytesRate(bps: number): string {
  if (!bps || !Number.isFinite(bps)) return '0 B/s'
  const mb = bps / (1024 * 1024)
  if (mb >= 1) return `${mb.toFixed(1)} MB/s`
  const kb = bps / 1024
  if (kb >= 1) return `${kb.toFixed(0)} KB/s`
  return `${bps.toFixed(0)} B/s`
}
function formatIOPS(iops: number): string {
  if (!iops || !Number.isFinite(iops)) return '0'
  if (iops >= 1000) return `${(iops / 1000).toFixed(1)}k`
  return iops.toFixed(0)
}

// state → label + colour. node_exporter encodes it the same way as zpool status.
const POOL_STATE: Record<number, { label: string; color: string }> = {
  0: { label: 'ONLINE',   color: 'text-accent border-accent/30 bg-accent/5' },
  1: { label: 'DEGRADED', color: 'text-yellow-400 border-yellow-800 bg-yellow-400/5' },
  2: { label: 'FAULTED',  color: 'text-red-400 border-red-800 bg-red-400/5' },
  3: { label: 'OFFLINE',  color: 'text-text-muted border-border' },
  4: { label: 'REMOVED',  color: 'text-red-400 border-red-800 bg-red-400/5' },
  5: { label: 'UNAVAIL',  color: 'text-red-400 border-red-800 bg-red-400/5' },
  6: { label: 'SUSPENDED', color: 'text-yellow-400 border-yellow-800 bg-yellow-400/5' },
}

function hitRateColor(rate: number): string {
  if (rate >= 95) return 'text-accent'
  if (rate >= 80) return 'text-secondary'
  if (rate >= 50) return 'text-yellow-400'
  return 'text-red-400'
}

interface CardShellProps {
  icon: React.ReactNode
  title: string
  subtitle?: string
  children: React.ReactNode
}
function CardShell({ icon, title, subtitle, children }: CardShellProps) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-3">
      <div className="flex items-center gap-2">
        {icon}
        <span className="text-text-muted text-[0.6875rem] font-medium uppercase tracking-[0.15em]">
          {title}
        </span>
        {subtitle && (
          <span className="text-text-muted/70 text-[0.6875rem] font-mono ml-auto">{subtitle}</span>
        )}
      </div>
      {children}
    </div>
  )
}

export default function ZFSMonitorRow() {
  const t = useTranslations('dashboard.zfs')
  const tu = useTranslations('ui')
  const data = useAggEntry<ZFSData>('normal.zfsMonitor').data

  if (!data) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {['ARC', 'L2ARC', 'ZFS pool'].map(name => (
          <div key={name} className="bg-surface border border-border rounded-xl p-4 h-40 flex items-center justify-center">
            <span className="text-text-muted text-xs">{t('loadingName', { name })}</span>
          </div>
        ))}
      </div>
    )
  }

  const { arc, l2arc, pool } = data
  const arcUsedPct  = arc.cMax > 0 ? (arc.size  / arc.cMax) * 100 : 0
  const l2CompressPct = l2arc.size > 0 ? (l2arc.asize / l2arc.size) * 100 : 0
  const poolStateInfo = POOL_STATE[pool.state] ?? { label: 'UNKNOWN', color: 'text-text-muted border-border' }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* ARC — RAM cache */}
      <CardShell
        icon={<Brain size={16} className="ic-storage" />}
        title={t('arcTitle')}
        subtitle={`${formatBytes(arc.size)} / ${formatBytes(arc.cMax)}`}
      >
        <div className="flex items-baseline justify-between">
          <div>
            <span className={`text-3xl font-bold font-mono ${hitRateColor(arc.hitRate5m)}`}>
              {arc.hitRate5m.toFixed(1)}
            </span>
            <span className={`text-lg ${hitRateColor(arc.hitRate5m)}`}>%</span>
            <span className="text-text-muted text-xs ml-2">{t('hit5m')}</span>
          </div>
          <span className="text-text-muted text-xs font-mono">
            {t('life', { value: arc.hitRateLife.toFixed(1) })}
          </span>
        </div>
        <div className="w-full bg-background rounded-full h-1.5">
          <div
            className="bg-accent h-1.5 rounded-full transition-all duration-500"
            style={{ width: `${Math.min(arcUsedPct, 100)}%` }}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={t('data')} value={formatBytes(arc.dataSize)} />
          <Stat label={t('metadata')} value={formatBytes(arc.metadataSize)} />
        </div>
      </CardShell>

      {/* L2ARC — SSD cache */}
      <CardShell
        icon={<Layers size={16} className="ic-storage" />}
        title={t('l2arcTitle')}
        subtitle={`${formatBytes(l2arc.size)} · ${t('alloc')} ${formatBytes(l2arc.asize)}`}
      >
        <div className="flex items-baseline justify-between">
          <div>
            <span className={`text-3xl font-bold font-mono ${hitRateColor(l2arc.hitRate5m)}`}>
              {l2arc.hitRate5m.toFixed(1)}
            </span>
            <span className={`text-lg ${hitRateColor(l2arc.hitRate5m)}`}>%</span>
            <span className="text-text-muted text-xs ml-2">{t('hit5m')}</span>
          </div>
          <span className="text-text-muted text-xs font-mono">
            {t('life', { value: l2arc.hitRateLife.toFixed(1) })}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={tu('dash.compression')} value={`${l2CompressPct.toFixed(0)}%`} />
          <Stat label={tu('dash.saved')} value={formatBytes(l2arc.size - l2arc.asize)} />
          <Stat label={t('read')} value={formatBytesRate(l2arc.readBytesRate)} icon={<ArrowDownToLine size={10} className="text-accent" />} />
          <Stat label={t('write')} value={formatBytesRate(l2arc.writeBytesRate)} icon={<ArrowUpFromLine size={10} className="text-secondary" />} />
        </div>
      </CardShell>

      {/* ZFS pool — state + I/O */}
      <CardShell
        icon={<Database size={16} className="ic-storage" />}
        title={t('poolTitle')}

      >
        <div className="flex items-center justify-between">
          <span className={`text-xs px-2 py-0.5 rounded border ${poolStateInfo.color}`}>
            {poolStateInfo.label}
          </span>
          {pool.state !== 0 && <AlertTriangle size={12} className="text-yellow-400" />}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Stat label={t('read')} value={formatBytesRate(pool.readBytesRate)} sub={`${formatIOPS(pool.readIOPS)} ${t('iops')}`} icon={<ArrowDownToLine size={10} className="text-accent" />} />
          <Stat label={t('write')} value={formatBytesRate(pool.writeBytesRate)} sub={`${formatIOPS(pool.writeIOPS)} ${t('iops')}`} icon={<ArrowUpFromLine size={10} className="text-secondary" />} />
        </div>
      </CardShell>
    </div>
  )
}
