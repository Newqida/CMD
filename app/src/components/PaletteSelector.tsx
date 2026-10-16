'use client'

import { useEffect, useState } from 'react'
import { Palette as PaletteIcon } from 'lucide-react'
import { usePalette, PALETTES, Palette } from './PaletteProvider'

// A tiny preview for each palette — 2 dots (accent+secondary) so the button
// shows the character of the theme without switching. The colours are hard-coded from
// globals.css — if they change there, change them here too.
const PREVIEW: Record<Palette, { a: string; b: string }> = {
  default:    { a: '#00e5a0', b: '#0084ff' },
  catppuccin: { a: '#cba6f7', b: '#89b4fa' },
  tokyonight: { a: '#7aa2f7', b: '#bb9af7' },
  nord:       { a: '#88c0d0', b: '#81a1c1' },
  gruvbox:    { a: '#fabd2f', b: '#83a598' },
  dracula:    { a: '#bd93f9', b: '#ff79c6' },
  rosepine:   { a: '#ebbcba', b: '#c4a7e7' },
}

export default function PaletteSelector() {
  const { palette, setPalette } = usePalette()
  const [mounted, setMounted] = useState(false)

  // usePalette() returns the default before hydration → render a placeholder
  // to avoid a hydration mismatch (same as ThemeToggle).
  useEffect(() => setMounted(true), [])

  if (!mounted) {
    return (
      <div className="flex flex-wrap gap-1 bg-background border border-border rounded p-1 opacity-50">
        {PALETTES.map(p => (
          <div key={p.value} className="px-3 py-1.5 text-body">
            <PaletteIcon size={14} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-1 bg-background border border-border rounded p-1">
      {PALETTES.map(p => {
        const active = palette === p.value
        const preview = PREVIEW[p.value]
        return (
          <button
            key={p.value}
            type="button"
            onClick={() => setPalette(p.value)}
            title={p.hint}
            className={`px-3 py-1.5 text-body rounded transition-colors flex items-center gap-2 ${
              active
                ? 'bg-accent/15 text-accent border border-accent/30'
                : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
            }`}
          >
            <span className="flex items-center -space-x-1">
              <span
                className="w-3 h-3 rounded-full border border-border"
                style={{ backgroundColor: preview.a }}
              />
              <span
                className="w-3 h-3 rounded-full border border-border"
                style={{ backgroundColor: preview.b }}
              />
            </span>
            <span>{p.label}</span>
          </button>
        )
      })}
    </div>
  )
}
