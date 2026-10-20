'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

export type Palette = 'default' | 'catppuccin' | 'tokyonight' | 'nord' | 'gruvbox' | 'dracula' | 'rosepine'

// Besides Default — well-known open colour schemes; the hint names the dark and light variant.
export const PALETTES: { value: Palette; label: string; hint: string }[] = [
  { value: 'default',    label: 'Default',     hint: 'emerald + blue' },
  { value: 'catppuccin', label: 'Catppuccin',  hint: 'Mocha / Latte' },
  { value: 'tokyonight', label: 'Tokyo Night', hint: 'Night / Day' },
  { value: 'nord',       label: 'Nord',        hint: 'Polar Night / Snow Storm' },
  { value: 'gruvbox',    label: 'Gruvbox',     hint: 'Dark hard / Light' },
  { value: 'dracula',    label: 'Dracula',     hint: 'Dracula / Alucard' },
  { value: 'rosepine',   label: 'Rosé Pine',   hint: 'Main / Dawn' },
]

const STORAGE_KEY = 'cmd-palette'
const ATTR = 'data-palette'

interface PaletteContextValue {
  palette: Palette
  setPalette: (p: Palette) => void
}

const PaletteContext = createContext<PaletteContextValue | null>(null)

// The palette is independent of the next-themes mode (light/dark). Stored in localStorage,
// applied through the data-palette attribute on <html>. globals.css has
// selectors like `[data-palette="nord"]` that override the CSS variables.
export default function PaletteProvider({ children }: { children: ReactNode }) {
  const [palette, setPaletteState] = useState<Palette>('default')

  // Initial load from localStorage. Done in useEffect so as not to break
  // SSR (the server knows nothing about localStorage). Before hydration the default palette applies —
  // a short flash on the first load is acceptable.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Palette | null
      if (stored && PALETTES.some(p => p.value === stored)) {
        queueMicrotask(() => setPaletteState(stored))
        document.documentElement.setAttribute(ATTR, stored)
      } else {
        document.documentElement.setAttribute(ATTR, 'default')
      }
    } catch {
      // localStorage unavailable (private mode / SSR) — silently use the default
    }
  }, [])

  const setPalette = (p: Palette) => {
    setPaletteState(p)
    document.documentElement.setAttribute(ATTR, p)
    try { localStorage.setItem(STORAGE_KEY, p) } catch {}
  }

  return (
    <PaletteContext.Provider value={{ palette, setPalette }}>
      {children}
    </PaletteContext.Provider>
  )
}

export function usePalette(): PaletteContextValue {
  const ctx = useContext(PaletteContext)
  if (!ctx) throw new Error('usePalette must be used within PaletteProvider')
  return ctx
}
