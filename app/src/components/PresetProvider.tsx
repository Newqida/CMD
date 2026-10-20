'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

// Preset (theme) — the visual layer on top of light/dark and the palette; the styles live in app/themes.css.
//   main     — the duty console: dark, monospace, side menu; palettes apply
//   graphite — a light studio dashboard: white cards with large corners, a pill menu on top
//   japan    — quiet glass: muted colours, translucent cards, compact, an icon rail that opens on hover
// Older presets (standard, aurora, slate, blueprint) were removed; a stored one falls back to main.

export type Preset = 'main' | 'graphite' | 'japan'

export const PRESETS: { value: Preset; label: string }[] = [
  { value: 'main', label: 'Main' },
  { value: 'graphite', label: 'Graphite' },
  { value: 'japan', label: 'Japan' },
]

const STORAGE_KEY = 'cmd-preset'
const ATTR = 'data-preset'

interface PresetContextValue {
  preset: Preset
  setPreset: (p: Preset) => void
}

const PresetContext = createContext<PresetContextValue | null>(null)

export default function PresetProvider({ children }: { children: ReactNode }) {
  const [preset, setPresetState] = useState<Preset>('main')

  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Preset | null
      if (stored && PRESETS.some(p => p.value === stored)) {
        queueMicrotask(() => setPresetState(stored))
        document.documentElement.setAttribute(ATTR, stored)
      } else {
        document.documentElement.setAttribute(ATTR, 'main')
      }
    } catch {}
  }, [])

  const setPreset = (p: Preset) => {
    setPresetState(p)
    document.documentElement.setAttribute(ATTR, p)
    try { localStorage.setItem(STORAGE_KEY, p) } catch {}
  }

  return (
    <PresetContext.Provider value={{ preset, setPreset }}>
      {children}
    </PresetContext.Provider>
  )
}

export function usePreset(): PresetContextValue {
  const ctx = useContext(PresetContext)
  if (!ctx) throw new Error('usePreset must be used within PresetProvider')
  return ctx
}
