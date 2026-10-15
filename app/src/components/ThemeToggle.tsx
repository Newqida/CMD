'use client'

import { useEffect, useState } from 'react'
import { useTheme } from 'next-themes'
import { Sun, Moon, Monitor } from 'lucide-react'

const options = [
  { value: 'light',  label: 'Light',  icon: Sun },
  { value: 'dark',   label: 'Dark',   icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const

export default function ThemeToggle() {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  // useTheme() возвращает undefined на сервере → чтобы избежать hydration
  // mismatch, рендерим плейсхолдер до момента mount.
  useEffect(() => setMounted(true), [])

  if (!mounted) {
    return (
      <div className="flex gap-1 bg-background border border-border rounded p-1">
        {options.map(o => (
          <div key={o.value} className="px-3 py-1.5 text-xs text-text-muted opacity-50">
            <o.icon size={14} />
          </div>
        ))}
      </div>
    )
  }

  return (
    <div className="flex gap-1 bg-background border border-border rounded p-1">
      {options.map(o => {
        const active = theme === o.value
        const Icon = o.icon
        return (
          <button
            key={o.value}
            type="button"
            onClick={() => setTheme(o.value)}
            className={`px-3 py-1.5 text-xs rounded transition-colors flex items-center gap-1.5 ${
              active
                ? 'bg-accent/15 text-accent border border-accent/30'
                : 'text-text-muted hover:text-text-primary hover:bg-hover/5 border border-transparent'
            }`}
          >
            <Icon size={14} />
            <span>{o.label}</span>
          </button>
        )
      })}
    </div>
  )
}
