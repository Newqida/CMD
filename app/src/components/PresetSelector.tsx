'use client'

import { useMounted } from '@/lib/useMounted'
import { Terminal, LayoutGrid, Droplets, type LucideIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { usePreset, PRESETS, Preset } from './PresetProvider'

const ICONS: Record<Preset, LucideIcon> = { main: Terminal, graphite: LayoutGrid, japan: Droplets }

export default function PresetSelector() {
  const { preset, setPreset } = usePreset()
  const t = useTranslations('settings.presets')
  const mounted = useMounted()

  if (!mounted) {
    return (
      <div className="flex flex-wrap gap-1 bg-background border border-border rounded-sm p-1 opacity-50">
        {PRESETS.map(p => (
          <div key={p.value} className="px-3 py-1.5 text-body">
            <Terminal size={14} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-1 bg-background border border-border rounded-sm p-1">
      {PRESETS.map(p => {
        const active = preset === p.value
        const Icon = ICONS[p.value]
        return (
          <button
            key={p.value}
            type="button"
            onClick={() => setPreset(p.value)}
            title={t(p.value)}
            className={`px-3 py-1.5 text-body rounded transition-colors flex items-center gap-2 ${
              active
                ? 'bg-accent/15 text-accent border border-accent/30'
                : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
            }`}
          >
            <Icon size={14} />
            <span>{p.label}</span>
          </button>
        )
      })}
    </div>
  )
}
