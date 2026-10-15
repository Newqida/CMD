'use client'

// Контейнеры и VM — компактная сетка кликабельных карточек (вместо широкой таблицы InfraTable).
// Клик по карточке → /infrastructure/{vmid}. Живые CPU/RAM — коллектор normal.guests (SSE, 15s).
// Управление питанием и «новый CT» сохранены (ссылка на старую карту /infrastructure/map удалена вместе с ней); VMID из power.blockedVmids (шлюз, CMD) заблокированы.

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { Box, Monitor, Plus, ChevronRight } from 'lucide-react'
import PowerActions from '@/components/infrastructure/PowerActions'
import CreateCtModal from '@/components/infrastructure/CreateCtModal'
import { useInventory } from '@/hooks/useInventory'
import { useAggEntry } from '@/lib/useAggEntry'

export interface GuestRow {
  vmid: number
  hostname: string
  type: 'CT' | 'VM'
  status: string
  vlan: number | null
  ip: string | null
  cpu: number | null
  ram: number | null
  os: string | null
  tags: string[]
}

interface LiveGuest { vmid: number; status: string; cpu?: number; cpus?: number; mem?: number; maxmem?: number; uptime?: number }

const POWER_BLOCKED_FALLBACK = [100, 140]

const VLAN_TONE: Record<number, string> = {
  10: 'text-blue-400 border-blue-800/70',
  20: 'text-purple-400 border-purple-800/70',
  30: 'text-orange-400 border-orange-800/70',
  40: 'text-accent border-accent/30',
  99: 'text-red-400 border-red-800/70',
}

type StatusFilter = 'all' | 'running' | 'stopped'

function fmtUptime(sec: number): string {
  if (sec >= 86400) return `${Math.floor(sec / 86400)}d ${Math.floor((sec % 86400) / 3600)}h`
  if (sec >= 3600) return `${Math.floor(sec / 3600)}h ${Math.floor((sec % 3600) / 60)}m`
  return `${Math.floor(sec / 60)}m`
}

function Meter({ label, ratio }: { label: string; ratio: number | null }) {
  const pct = ratio === null ? 0 : Math.min(100, Math.max(0, ratio * 100))
  const tone = pct >= 90 ? 'bg-red-400' : pct >= 75 ? 'bg-yellow-400' : 'bg-accent'
  return (
    <div className="flex items-center gap-2">
      <span className="w-7 text-[0.6875rem] uppercase tracking-wide text-text-muted">{label}</span>
      <div className="h-1 flex-1 rounded-full bg-background">
        <div className={`h-1 rounded-full ${tone} transition-all duration-700`} style={{ width: `${pct}%` }} />
      </div>
      <span className="w-9 text-right font-mono text-[0.6875rem] text-text-muted">{ratio === null ? '—' : `${pct.toFixed(0)}%`}</span>
    </div>
  )
}

export default function GuestGrid({ rows }: { rows: GuestRow[] }) {
  const t = useTranslations('infrastructure')
  const th = useTranslations('infrastructure.hw')
  const router = useRouter()
  const inv = useInventory()
  const blocked = inv?.power.blockedVmids ?? POWER_BLOCKED_FALLBACK
  const live = useAggEntry<LiveGuest[]>('normal.guests').data
  const [filter, setFilter] = useState<StatusFilter>('all')
  const [showCreate, setShowCreate] = useState(false)

  const liveBy = useMemo(() => new Map((Array.isArray(live) ? live : []).map(g => [g.vmid, g])), [live])

  // статус — живой, если есть (после старт/стоп карточка обновится сама)
  const merged = useMemo(() => rows.map(r => ({ ...r, status: liveBy.get(r.vmid)?.status ?? r.status, live: liveBy.get(r.vmid) })), [rows, liveBy])
  const running = merged.filter(r => r.status === 'running').length
  const shown = merged
    .filter(r => filter === 'all' || r.status === filter)
    .sort((a, b) => (a.status === b.status ? a.vmid - b.vmid : a.status === 'running' ? -1 : 1))

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex flex-wrap items-center gap-3 mb-3">
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{th('guestsTitle')}</span>
        <div className="flex rounded-md border border-border overflow-hidden text-[0.75rem]">
          {(['all', 'running', 'stopped'] as const).map(f => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={`px-2.5 py-1 transition-colors ${filter === f ? 'bg-accent/15 text-accent' : 'text-text-muted hover:text-text-primary'}`}
            >
              {t(`filters.${f}`)}
              <span className="ml-1 font-mono opacity-70">
                {f === 'all' ? merged.length : f === 'running' ? running : merged.length - running}
              </span>
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-3">
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[0.75rem] text-text-muted hover:text-accent hover:border-accent/40 transition-colors"
          >
            <Plus size={11} /> {t('actions.newCt')}
          </button>
        </div>
      </div>

      <CreateCtModal open={showCreate} onClose={() => setShowCreate(false)} />

      {shown.length === 0 ? (
        <div className="text-xs text-text-muted py-8 text-center">{t('table.empty')}</div>
      ) : (
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {shown.map(g => {
            const on = g.status === 'running'
            const cpu = on && g.live?.cpu !== undefined ? g.live.cpu : null
            const mem = on && g.live?.mem !== undefined && g.live.maxmem ? g.live.mem / g.live.maxmem : null
            return (
              <div
                key={g.vmid}
                role="link"
                tabIndex={0}
                onClick={() => router.push(`/infrastructure/${g.vmid}`)}
                onKeyDown={e => { if (e.key === 'Enter') router.push(`/infrastructure/${g.vmid}`) }}
                className={`group relative rounded-lg border px-3 py-2.5 cursor-pointer transition-all duration-150
                  hover:-translate-y-[1px] hover:border-accent/50 hover:shadow-[0_4px_18px_-8px_rgb(var(--accent)/0.5)]
                  ${on ? 'border-border bg-background/40' : 'border-border/50 bg-background/20 opacity-70 hover:opacity-100'}`}
              >
                <div className="flex items-center gap-2">
                  <span className="relative flex h-2 w-2 shrink-0">
                    {on && <span className="absolute inline-flex h-full w-full rounded-full bg-accent opacity-60 animate-ping" style={{ animationDuration: '2.5s' }} />}
                    <span className={`relative inline-flex h-2 w-2 rounded-full ${on ? 'bg-accent' : 'bg-text-muted/40'}`} />
                  </span>
                  {g.type === 'CT' ? <Box size={13} className="text-text-muted" /> : <Monitor size={13} className="text-text-muted" />}
                  <span className="font-medium text-sm text-text-primary truncate">{g.hostname}</span>
                  <span className="font-mono text-[0.6875rem] text-text-muted">{g.type} {g.vmid}</span>
                  <ChevronRight size={14} className="ml-auto text-text-muted/40 group-hover:text-accent group-hover:translate-x-0.5 transition-all" />
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[0.6875rem]">
                  <span className={`rounded border px-1.5 py-[1px] font-mono ${g.vlan ? (VLAN_TONE[g.vlan] ?? 'text-text-muted border-border') : 'text-text-muted border-border'}`}>
                    {g.vlan ? `VLAN ${g.vlan}` : th('noVlan')}
                  </span>
                  {g.ip && <span className="font-mono text-text-muted">{g.ip}</span>}
                  {on && g.live?.uptime ? <span className="ml-auto text-text-muted/70">{th('uptime', { v: fmtUptime(g.live.uptime) })}</span> : null}
                </div>

                <div className="mt-2 space-y-1">
                  <Meter label="CPU" ratio={cpu} />
                  <Meter label="RAM" ratio={mem} />
                </div>

                {/* питание: клики не должны открывать страницу гостя */}
                <div className="mt-2 flex justify-end" onClick={e => e.stopPropagation()} onKeyDown={e => e.stopPropagation()} role="presentation">
                  <PowerActions vmid={g.vmid} hostname={g.hostname} status={g.status} blocked={blocked.includes(g.vmid)} />
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
