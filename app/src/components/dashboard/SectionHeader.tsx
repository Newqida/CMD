'use client'

import { ExternalLink } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { grafanaUrl, type GrafanaDashboard } from '@/lib/grafana'
import { useInventory } from '@/hooks/useInventory'

// Заголовок раздела Dashboard + ссылки «Подробно в Grafana» на дашборды Grafana.
export default function SectionHeader({ title, grafana = [] }: {
  title: string
  grafana?: { dashboard: GrafanaDashboard; label?: string }[]
}) {
  const t = useTranslations('dashboard.sections')
  return (
    <div className="flex items-center gap-3 pt-2">
      <h2 className="text-text-muted text-xs font-semibold uppercase tracking-widest">{title}</h2>
      <div className="h-px flex-1 bg-border/60" />
      {grafana.map(g => (
        <GrafanaLink key={g.dashboard} dashboard={g.dashboard} label={g.label ?? t('grafana')} />
      ))}
    </div>
  )
}

export function GrafanaLink({ dashboard, label, className = '' }: {
  dashboard: GrafanaDashboard
  label?: string
  className?: string
}) {
  const t = useTranslations('dashboard.sections')
  const g = useInventory()?.grafana
  const base = g?.url
  if (!base) return null
  return (
    <a
      href={grafanaUrl(base, dashboard, g?.dashboards)}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex items-center gap-1 text-[0.75rem] text-text-muted hover:text-accent transition-colors ${className}`}
    >
      {label ?? t('grafana')}
      <ExternalLink size={11} />
    </a>
  )
}
