'use client'

import { useEffect, useState } from 'react'
import { Database, Thermometer, Activity } from 'lucide-react'
import { usePreset } from '@/components/PresetProvider'

// Ambient pills — маленькие "живые" показатели рядом с TopNav иконками.
// Смысл — как в japan-эстетике: тихие природные индикаторы (комнатная
// температура, ритм системы, свежесть бэкапа), не активные кнопки.
//
// Рендерятся ТОЛЬКО в japan preset (см. usePreset). В main скрыты
// чтобы не засорять и без того плотную панель.
//
// Poll /api/topnav/ambient каждые 20s. Если tab hidden — паузим.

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

  if (preset !== 'japan') return null

  const backupOk  = data?.backupAgeSec != null && data.backupAgeSec < 26 * 3600   // <26h
  const backupOld = data?.backupAgeSec != null && data.backupAgeSec >= 26 * 3600
  const cpuHot    = (data?.hostCpuAvgPct ?? 0) >= 70

  return (
    <div className="hidden md:flex items-center gap-1.5 pr-2 border-r border-white/10">
      {data?.backupAgeSec != null && (
        <Pill
          icon={<Database size={11} />}
          value={formatAge(data.backupAgeSec)}
          tone={backupOld ? 'warn' : backupOk ? 'accent' : 'muted'}
          title={`Last pg_dump: ${formatAge(data.backupAgeSec)} ago`}
        />
      )}
      {data?.hostAmbientC != null && (
        <Pill
          icon={<Thermometer size={11} />}
          value={`${data.hostAmbientC}°`}
          tone={data.hostAmbientC >= 30 ? 'warn' : 'muted'}
          title={`Room ambient ${data.hostAmbientC}°C (inlet)`}
        />
      )}
      {data?.hostCpuAvgPct != null && (
        <Pill
          icon={<Activity size={11} />}
          value={`${data.hostCpuAvgPct.toFixed(0)}%`}
          tone={cpuHot ? 'warn' : 'muted'}
          title={`Cluster CPU avg ${data.hostCpuAvgPct}%`}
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
    :                   'text-text-muted bg-white/5 border-white/10'
  return (
    <div
      title={title}
      className={`inline-flex items-center gap-1 px-2 py-1 rounded-full border text-[0.6875rem] font-mono tabular-nums ${toneClass}`}
    >
      {icon}
      {value}
    </div>
  )
}
