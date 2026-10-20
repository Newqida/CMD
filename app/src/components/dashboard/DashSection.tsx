'use client'

// A collapsible Dashboard section: a button header, Grafana links, content.
// What is collapsed is remembered in the browser (localStorage), per user. In the compact Japan theme every section
// except the Summary starts collapsed until the user opens it; the Grafana links and actions show on header hover.

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { GrafanaLink } from './SectionHeader'
import { usePreset } from '@/components/PresetProvider'
import type { GrafanaDashboard } from '@/lib/grafana'

export default function DashSection({ id, title, grafana = [], actions, children }: {
  id: string; title: string; grafana?: { dashboard: GrafanaDashboard; label?: string }[]; actions?: ReactNode; children: ReactNode
}) {
  const { preset } = usePreset()
  const [open, setOpen] = useState(true)
  useEffect(() => {
    try {
      const stored = localStorage.getItem(`dash.section.${id}`)
      const next = stored === null ? !(preset === 'japan' && id !== 'overview') : stored !== '0'
      queueMicrotask(() => setOpen(next))
    } catch { /* no localStorage — simply expanded */ }
  }, [id, preset])
  const toggle = () => setOpen(v => {
    try { localStorage.setItem(`dash.section.${id}`, v ? '0' : '1') } catch { /* ignore */ }
    return !v
  })
  return (
    <section className="space-y-4">
      <div className="section-head flex items-center gap-3 pt-2">
        <button type="button" onClick={toggle} aria-expanded={open}
          className="flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors text-xs">
          <ChevronDown size={14} className={`transition-transform ${open ? '' : '-rotate-90'}`} />
          <h2 className="text-sm font-medium text-text-primary">{title}</h2>
        </button>
        <div className="h-px flex-1 bg-border/60" />
        <span className="section-tools flex items-center gap-3">
          {actions}
          {grafana.map(g => <GrafanaLink key={g.dashboard} dashboard={g.dashboard} label={g.label} />)}
        </span>
      </div>
      {open && children}
    </section>
  )
}
