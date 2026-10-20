'use client'

// Load per CPU thread as vertical bars, like btop. Data — fast.cpuCores (the Proxmox node).
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import { Cpu } from 'lucide-react'

const tone = (p: number) => (p >= 85 ? 'bg-red-400' : p >= 60 ? 'bg-yellow-400' : 'bg-accent')

export default function CoreBars({ className = '' }: { className?: string }) {
  const t = useTranslations('dashboard.node')
  const cores = useAggEntry<{ cpu: number; pct: number }[]>('fast.cpuCores').data
  const list = Array.isArray(cores) ? cores : []
  const avg = list.length ? list.reduce((a, c) => a + c.pct, 0) / list.length : 0
  return (
    <div className={className}>
      <div className="flex items-center gap-2 mb-1.5">
        <Cpu size={12} className="text-text-muted text-xs" />
        <span className="text-text-muted text-xs">{t('cores')}</span>
        {list.length > 0 && <span className="text-text-muted text-xs ml-auto font-mono">{t('coresAvg', { v: avg.toFixed(0) })}</span>}
      </div>
      {list.length === 0 ? <div className="h-9 flex items-center text-xs text-text-muted">—</div> : (
      <div className="flex items-end gap-[3px] h-9">
        {list.map(c => (
          <div key={c.cpu} title={t('coreTip', { n: c.cpu, v: c.pct.toFixed(0) })} className="flex-1 h-full bg-background rounded-xs flex items-end overflow-hidden">
            <div className={`w-full rounded-xs h-full origin-bottom transition-transform duration-300 ${tone(c.pct)}`}
              style={{ transform: `scaleY(${Math.min(1, Math.max(4, c.pct) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
          </div>
        ))}
      </div>
      )}
    </div>
  )
}
