'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

// Preset — a visual layer on top of theme (dark/light) and palette (colours).
// Responsible for the layout structure: sidebar, header, backgrounds, glassmorphism.
//
// 'main'     — classic: opaque sidebar, solid cards, dark background
// 'japan'    — "paper and ink": own colours (washi / sumi / vermilion), serif headings, borderless sheets, header menu
// 'standard' — "Standart": a neutral portable layout (top nav, solid cards,
//              no background image and no glass). The reference for moving to another
//              server — nothing host-specific, a clean base.
//
// Layer stack: theme (light/dark) → palette (colors) → preset (layout style).

export type Preset = 'main' | 'japan' | 'standard' | 'aurora' | 'graphite' | 'slate' | 'blueprint'

export const PRESETS: { value: Preset; label: string; hint: string }[] = [
  { value: 'main',     label: 'Main',     hint: 'default layout — sidebar + solid cards' },
  { value: 'japan',    label: 'Japan',    hint: 'paper & ink — washi, serif headings, vermilion accent' },
  { value: 'standard', label: 'Standart', hint: 'portable baseline — top nav, solid cards, no background' },
  { value: 'aurora',    label: 'Aurora',    hint: 'violet glow — glass cards, pill menu' },
  { value: 'graphite',  label: 'Graphite',  hint: 'monochrome — wide caps, red only for trouble' },
  { value: 'slate',     label: 'Slate',     hint: 'blue-grey — soft raised cards, floating sidebar' },
  { value: 'blueprint', label: 'Blueprint', hint: 'wireframe — thick outlines, hard shadows' },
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
        setPresetState(stored)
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
