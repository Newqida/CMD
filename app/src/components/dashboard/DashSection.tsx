'use client'

// Раздел Dashboard, который можно свернуть: заголовок-кнопка, ссылки на Grafana, содержимое.
// Что свёрнуто — запоминается в браузере (localStorage), у каждого пользователя своё.

import { useEffect, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { GrafanaLink } from './SectionHeader'
import type { GrafanaDashboard } from '@/lib/grafana'

export default function DashSection({ id, title, grafana = [], children }: {
  id: string; title: string; grafana?: { dashboard: GrafanaDashboard; label?: string }[]; children: ReactNode
}) {
  const [open, setOpen] = useState(true)
  useEffect(() => {
    try { if (localStorage.getItem(`dash.section.${id}`) === '0') setOpen(false) } catch { /* без localStorage — просто раскрыто */ }
  }, [id])
  const toggle = () => setOpen(v => {
    try { localStorage.setItem(`dash.section.${id}`, v ? '0' : '1') } catch { /* ignore */ }
    return !v
  })
  return (
    <section className="space-y-4">
      <div className="flex items-center gap-3 pt-2">
        <button type="button" onClick={toggle} aria-expanded={open}
          className="flex items-center gap-1.5 text-text-muted hover:text-text-primary transition-colors">
          <ChevronDown size={14} className={`transition-transform ${open ? '' : '-rotate-90'}`} />
          <h2 className="text-xs font-semibold uppercase tracking-widest">{title}</h2>
        </button>
        <div className="h-px flex-1 bg-border/60" />
        {grafana.map(g => <GrafanaLink key={g.dashboard} dashboard={g.dashboard} label={g.label} />)}
      </div>
      {open && children}
    </section>
  )
}
