'use client'

import { useEffect, useState } from 'react'
import { Layout, Mountain, LayoutGrid, Sparkles, Contrast, MountainSnow, PenTool } from 'lucide-react'
import { usePreset, PRESETS, Preset } from './PresetProvider'

const ICONS: Record<Preset, typeof Layout> = {
  main:     Layout,
  japan:    Mountain,
  standard: LayoutGrid,
  aurora:    Sparkles,
  graphite:  Contrast,
  slate:     MountainSnow,
  blueprint: PenTool,
}

export default function PresetSelector() {
  const { preset, setPreset } = usePreset()
  const [mounted, setMounted] = useState(false)

  useEffect(() => setMounted(true), [])

  if (!mounted) {
    return (
      <div className="flex flex-wrap gap-1 bg-background border border-border rounded p-1 opacity-50">
        {PRESETS.map(p => (
          <div key={p.value} className="px-3 py-1.5 text-body">
            <Layout size={14} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-1 bg-background border border-border rounded p-1">
      {PRESETS.map(p => {
        const active = preset === p.value
        const Icon = ICONS[p.value]
        return (
          <button
            key={p.value}
            type="button"
            onClick={() => setPreset(p.value)}
            title={p.hint}
            className={`px-3 py-1.5 text-body rounded transition-colors flex items-center gap-2 ${
              active
                ? 'bg-accent/15 text-accent border border-accent/30'
                : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
            }`}
          >
            <Icon size={13} />
            <span>{p.label}</span>
          </button>
        )
      })}
    </div>
  )
}
