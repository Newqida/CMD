'use client'

import { useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { HardDrive, Database, FolderOpen, AlertCircle } from 'lucide-react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'

// Proxmox storage overview. Data from the normal.storages collector (src/lib/collect)
// (Proxmox API /nodes/{node}/storage), refreshed every 15s.
//
// Only the main storages are shown. Backup/ISO storages
// live on the pool and are already visible through the ZFS card, no point duplicating them.

interface Storage {
  storage: string
  type: string
  content: string
  active: number
  total: number
  used: number
  avail: number
  used_fraction: number
}

// Visual attributes for every storage — icon + path caption.
const STORAGE_META: Record<string, { label: string; path: string; icon: typeof HardDrive }> = {
  local:   { label: 'local',   path: '/var/lib/vz',    icon: FolderOpen },
  Data:    { label: 'Data',    path: '/mnt/data',      icon: HardDrive  },
  Storage: { label: 'Storage', path: 'ZFS',            icon: Database   },
}

// Display order — fixed, by importance.
const ORDER = ['local', 'Data', 'Storage'] as const

function fmtBytes(n: number): string {
  if (!n || !Number.isFinite(n)) return '—'
  const gb = n / (1024 ** 3)
  if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`
  if (gb >= 10)   return `${gb.toFixed(0)} GB`
  return `${gb.toFixed(1)} GB`
}

// Progress bar colour by usage — green up to 70%, yellow up to 90%, red above.
function usageColor(frac: number): string {
  if (frac >= 0.9) return 'bg-red-500/70'
  if (frac >= 0.7) return 'bg-amber-500/70'
  return 'bg-accent/70'
}

interface Props {
  // When true — render without bg-surface/border/rounded/padding (the parent
  // provides the container). Used in the combined
  // Storages + Vdev I/O card on the Dashboard.
  bare?: boolean
}

export default function StoragesOverview({ bare = false }: Props) {
  const tu = useTranslations('ui')
  const { snap, err } = useAgg('normal')

  const items = useMemo<Storage[]>(() => {
    if (!snap) return []
    const raw = pick<Storage[]>(snap, 'normal.storages')?.data ?? []
    // Filter by ORDER and keep the order.
    const byName = new Map(raw.map(s => [s.storage, s]))
    return ORDER.map(name => byName.get(name)).filter(Boolean) as Storage[]
  }, [snap])

  const Wrapper = bare
    ? ({ children }: { children: React.ReactNode }) => (
        <div className="flex flex-col gap-3">{children}</div>
      )
    : ({ children }: { children: React.ReactNode }) => (
        <div className="bg-surface border border-border rounded-xl p-4 flex flex-col gap-3">
          {children}
        </div>
      )

  return (
    <Wrapper>
      <div className="flex items-center gap-2">
        <HardDrive size={16} className="ic-storage" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          Storages · usage
        </span>
      </div>

      {err && (
        <div className="text-red-400 text-xs py-4 flex items-center gap-2">
          <AlertCircle size={12} /> {err}
        </div>
      )}

      {!snap && !err && (
        <div className="text-text-muted text-xs py-6 text-center">{tu('loading')}</div>
      )}

      {snap && items.length === 0 && !err && (
        <div className="text-text-muted text-xs py-6 text-center">
          Storages: no data from the Proxmox API. Check PROXMOX_TOKEN_SECRET in the cc-app .env.
        </div>
      )}

      {items.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {items.map(s => (
            <StorageTile key={s.storage} storage={s} />
          ))}
        </div>
      )}
    </Wrapper>
  )
}

function StorageTile({ storage }: { storage: Storage }) {
  const meta = STORAGE_META[storage.storage]
  const Icon = meta?.icon ?? HardDrive
  const label = meta?.label ?? storage.storage
  const frac = storage.total > 0 ? storage.used / storage.total : storage.used_fraction
  const pct = Math.min(100, Math.round(frac * 100))
  const offline = !storage.active

  return (
    <div className={`bg-background/40 border rounded-lg p-3 flex flex-col gap-2 ${
      offline ? 'border-red-500/30 opacity-60' : 'border-border/60'
    }`}>
      <div className="flex items-center gap-2">
        <Icon size={14} className="text-text-muted shrink-0" />
        <span className="text-text-primary text-sm font-medium">{label}</span>
        {offline && (
          <span className="ml-auto text-[0.6875rem] text-red-400 font-mono">offline</span>
        )}
      </div>

      {/* Progress bar */}
      <div className="h-1.5 bg-border/40 rounded-full overflow-hidden">
        <div
          className={`h-full ${usageColor(frac)} transition-all`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="flex items-baseline gap-2 flex-wrap">
        <span className="text-text-primary text-lg font-mono tabular-nums leading-none">
          {pct}%
        </span>
        <span className="text-text-muted text-xs font-mono">
          {fmtBytes(storage.used)} / {fmtBytes(storage.total)}
        </span>
      </div>

    </div>
  )
}
