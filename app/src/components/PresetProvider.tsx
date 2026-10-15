'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

// Preset — визуальный слой поверх theme (dark/light) и palette (colors).
// Отвечает за структуру layout: sidebar, header, backgrounds, glassmorphism.
//
// 'main'     — классика: opaque sidebar, solid cards, dark bg
// 'japan'    — «бумага и тушь»: свои цвета (васи / суми / киноварь), засечки, листы без рамок, меню-шапка
// 'standard' — «Standart»: нейтральный портируемый layout (top nav, solid cards,
//              без фонового изображения и glass). Эталон для переноса на другой
//              сервер — ничего хоста-специфичного, чистая база.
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
