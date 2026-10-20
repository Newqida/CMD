'use client'

import { useEffect, useState } from 'react'
import { Database, Thermometer, Activity } from 'lucide-react'
import { usePreset } from '@/components/PresetProvider'
import { useTranslations } from 'next-intl'

// Ambient pills — small "live" values next to the TopNav icons.
// The idea fits the Japan look: quiet natural indicators (room
// temperature, system rhythm, backup freshness), not active buttons.
//
// Rendered ONLY in the japan preset (see usePreset). Hidden in main
// so as not to clutter an already dense panel.
//
// Polls /api/topnav/ambient every 20s. Paused while the tab is hidden.

interface AmbientPayload {
  backupAgeSec:  number | null
  hostAmbientC:  number | null
  hostCpuAvgPct: number | null
}

const POLL_MS = 20_000

function formatAge(sec: number): string {
  if (sec < 60)   return `${sec}s`
  if (sec < 3600) return `${Math.round(sec / 60)}m`
  if (sec < 86400) return `${Math.round(sec / 3600)}h`
  return `${Math.round(sec / 86400)}d`
}

export default function AmbientPills() {
  const { preset } = usePreset()
  const ta = useTranslations('ambient')
  const [data, setData] = useState<AmbientPayload | null>(null)

  useEffect(() => {
    if (preset !== 'japan') return
    let cancelled = false
    const load = async () => {
      try {
        const r = await fetch('/api/topnav/ambient', { cache: 'no-store' })
        if (!r.ok) return
        const j = await r.json() as AmbientPayload
        if (!cancelled) setData(j)
      } catch {}
    }
    load()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load()
    }, POLL_MS)
    return () => { cancelled = true; clearInterval(t) }
  }, [preset])

  if (preset !== 'graphite') return null

  const backupOk  = data?.backupAgeSec != null && data.backupAgeSec < 26 * 3600   // <26h
  const backupOld = data?.backupAgeSec != null && data.backupAgeSec >= 26 * 3600
  const cpuHot    = (data?.hostCpuAvgPct ?? 0) >= 70

  return (
    <div className="hidden md:flex items-center gap-1.5 pr-2 border-r border-hover/10">
      {data?.backupAgeSec != null && (
        <Pill
          icon={<Database size={12} />}
          value={formatAge(data.backupAgeSec)}
          tone={backupOld ? 'warn' : backupOk ? 'accent' : 'muted'}
          title={ta('backup', { v: formatAge(data.backupAgeSec) })}
        />
      )}
      {data?.hostAmbientC != null && (
        <Pill
          icon={<Thermometer size={12} />}
          value={`${data.hostAmbientC}°`}
          tone={data.hostAmbientC >= 30 ? 'warn' : 'muted'}
          title={ta('ambient', { v: data.hostAmbientC })}
        />
      )}
      {data?.hostCpuAvgPct != null && (
        <Pill
          icon={<Activity size={12} />}
          value={`${data.hostCpuAvgPct.toFixed(0)}%`}
          tone={cpuHot ? 'warn' : 'muted'}
          title={ta('cpu', { v: data.hostCpuAvgPct.toFixed(0) })}
        />
      )}
    </div>
  )
}

function Pill({
  icon, value, tone, title,
}: {
  icon: React.ReactNode
  value: string
  tone: 'accent' | 'muted' | 'warn'
  title: string
}) {
  const toneClass =
    tone === 'accent' ? 'text-accent bg-accent/10 border-accent/25'
    : tone === 'warn' ? 'text-yellow-300 bg-yellow-300/10 border-yellow-300/30'
    :                   'text-text-muted bg-hover/5 border-hover/10'
  return (
    <div
      title={title}
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border text-body font-mono tabular-nums ${toneClass}`}
    >
      {icon}
      {value}
    </div>
  )
}
