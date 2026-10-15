'use client'

import { useTranslations } from 'next-intl'
import { useMemo } from 'react'
import { HardDrive, Database, FolderOpen, AlertCircle } from 'lucide-react'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'

// Overview для Proxmox storages. Данные — из коллектора normal.storages (src/lib/collect)
// (proxmox API /nodes/{node}/storage), обновляется каждые 30s.
//
// Показываем только основные 3 хранилища (local, Data, Storage). Backups/ISO
// живут на pool и уже видны через ZFS card, дублировать смысла нет.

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

// Визуальные атрибуты для каждого storage — иконка + подпись пути.
const STORAGE_META: Record<string, { label: string; path: string; icon: typeof HardDrive }> = {
  local:   { label: 'local',   path: '/var/lib/vz',    icon: FolderOpen },
  Data:    { label: 'Data',    path: '/mnt/data',      icon: HardDrive  },
  Storage: { label: 'Storage', path: 'ZFS',            icon: Database   },
}

// Порядок отображения — фиксированный, по важности.
const ORDER = ['local', 'Data', 'Storage'] as const

function fmtBytes(n: number): string {
  if (!n || !Number.isFinite(n)) return '—'
  const gb = n / (1024 ** 3)
  if (gb >= 1024) return `${(gb / 1024).toFixed(2)} TB`
  if (gb >= 10)   return `${gb.toFixed(0)} GB`
  return `${gb.toFixed(1)} GB`
}

// Цвет прогресс-бара по загруженности — зелёный до 70%, жёлтый до 90%, красный дальше.
function usageColor(frac: number): string {
  if (frac >= 0.9) return 'bg-red-500/70'
  if (frac >= 0.7) return 'bg-amber-500/70'
  return 'bg-accent/70'
}

interface Props {
  // Когда true — рендерим без bg-surface/border/rounded/padding (родитель
  // сам предоставит контейнер). Используется в комбинированной карточке
  // Storages + Vdev I/O на Dashboard.
  bare?: boolean
}

export default function StoragesOverview({ bare = false }: Props) {
  const tu = useTranslations('ui')
  const { snap, err } = useAgg('normal')

  const items = useMemo<Storage[]>(() => {
    if (!snap) return []
    const raw = pick<Storage[]>(snap, 'normal.storages')?.data ?? []
    // Фильтруем по ORDER + сохраняем порядок.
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
          Storages: нет данных из Proxmox API. Проверь PROXMOX_TOKEN_SECRET в .env cc-app.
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
