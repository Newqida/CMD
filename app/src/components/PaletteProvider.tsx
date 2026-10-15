'use client'

import { createContext, useContext, useEffect, useState, ReactNode } from 'react'

export type Palette = 'default' | 'catppuccin' | 'tokyonight' | 'nord' | 'gruvbox' | 'dracula' | 'rosepine'

// Кроме Default — известные открытые цветовые схемы; hint называет тёмный и светлый вариант.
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

// Palette независим от next-themes mode (light/dark). Хранится в localStorage,
// применяется через атрибут data-palette на <html>. CSS в globals.css содержит
// селекторы `[data-palette="nord"]` и т. д. которые оверрайдят CSS-переменные.
export default function PaletteProvider({ children }: { children: ReactNode }) {
  const [palette, setPaletteState] = useState<Palette>('default')

  // Первичная загрузка из localStorage. Делается в useEffect чтобы не сломать
  // SSR (server не знает localStorage). До гидрации применяется default палитра —
  // короткий flash при первой загрузке допустим.
  useEffect(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY) as Palette | null
      if (stored && PALETTES.some(p => p.value === stored)) {
        setPaletteState(stored)
        document.documentElement.setAttribute(ATTR, stored)
      } else {
        document.documentElement.setAttribute(ATTR, 'default')
      }
    } catch {
      // localStorage недоступен (private mode / SSR) — молча используем default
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
