'use client'

// Свои показатели: плитки, заданные в редакторе площадки (запрос PromQL → число). Раздел виден, только если плитки есть.

import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import type { CustomTileValue } from '@/lib/collect/collectors/normal'
import DashSection from './DashSection'
import Stat from './Stat'

const fmt = (v: number, decimals: number | null) => v.toLocaleString(undefined, { maximumFractionDigits: decimals ?? (Math.abs(v) >= 100 ? 0 : 2), minimumFractionDigits: decimals ?? 0 })

export default function CustomTiles() {
  const tu = useTranslations('ui')
  const d = useAggEntry<CustomTileValue[]>('normal.customTiles').data
  const tiles = Array.isArray(d) ? d : []
  if (tiles.length === 0) return null
  return (
    <DashSection id="custom" title={tu('dash.secCustom')}>
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
          {tiles.map((t, i) => {
            const tone = t.value === null ? 'text-text-muted' : t.bad !== null && t.value >= t.bad ? 'text-red-400' : t.warn !== null && t.value >= t.warn ? 'text-yellow-400' : 'text-text-primary'
            return <Stat key={`${t.title}${i}`} label={t.title} tone={tone} value={t.value === null ? '—' : `${fmt(t.value, t.decimals)}${t.unit ? ` ${t.unit}` : ''}`} sub={t.error ?? undefined} />
          })}
        </div>
      </div>
    </DashSection>
  )
}
