'use client'

import InfoHint from '@/components/InfoHint'
import { Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useServerEntry } from './ServerContext'

interface PowerData {
  watts: number
  psu: { name: string; amps: number; volts: number }[]
  status: string
  price: number | null
  currency: string
  psuWatts: number
  psuCount: number
  error: string | null
}

// Colour thresholds from one PSU rating of the server template (redundant PSUs: one must carry the whole load):
// from 60% of it — yellow, from 80% — red. Unknown rating — 300 / 400 W, the bar scale is 500 W.
function scale(p: PowerData) {
  const max = p.psuWatts > 0 ? p.psuWatts : 500
  return { max, warn: p.psuWatts > 0 ? max * 0.6 : 300, bad: p.psuWatts > 0 ? max * 0.8 : 400 }
}
const tone = (w: number, s: ReturnType<typeof scale>, kind: 'text' | 'bg') =>
  `${kind}-${w >= s.bad ? 'red-400' : w >= s.warn ? 'yellow-400' : 'accent'}`

const kwh = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2))
const money = (v: number, cur: string) => `${v >= 100 ? v.toFixed(0) : v.toFixed(2)}${cur ? ` ${cur}` : ''}`

export default function PowerCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.power')
  const { status, data: p } = useServerEntry<PowerData>('slow.power')
  const sc = p ? scale(p) : null
  const hours = [
    { key: 'hour', label: t('hour'), h: 1 },
    { key: 'day', label: t('day'), h: 24 },
    { key: 'month', label: t('month'), h: 24 * 30 },
    { key: 'year', label: t('year'), h: 24 * 365 },
  ]

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col @container">
      <div className="flex items-center gap-2 mb-3">
        <Zap size={16} className="ic-power" />
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <InfoHint text={tuH('hint.power')} />
        <span className="ml-auto flex items-center gap-3">
          {p?.error && <span className="text-body text-yellow-400" title={p.error}>{t('error')}</span>}
        </span>
      </div>

      {!p && <div className="text-xs text-text-muted py-6 text-center">{status.loading ? t('loading') : t('notConfigured')}</div>}

      {p && sc && p.watts > 0 && (
        <>
          {/* Current draw */}
          <div className="mb-3">
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-text-muted text-xs">{t('currentDraw')}</span>
              <span className={`text-sm font-mono font-normal ${tone(p.watts, sc, 'text')}`}>{p.watts} W</span>
            </div>
            <div className="w-full bg-background rounded-full h-1.5">
              <div className={`${tone(p.watts, sc, 'bg')} h-1.5 rounded-full w-full origin-left transition-transform duration-300 `} style={{ transform: `scaleX(${Math.min(1, (Math.min((p.watts / sc.max) * 100, 100)) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
            </div>
          </div>

          {/* PSU breakdown + balance (smaller PSU / larger; ~0% — one PSU is not working) */}
          {p.psu.length > 0 && (
            <div className={`flex-1 grid gap-2 mb-3 ${p.psu.length === 1 ? '' : 'grid-cols-2 @md:grid-cols-3'}`}>
              {p.psu.map(psu => (
                <div key={psu.name} className="rounded-lg border border-border/60 bg-background/30 px-3 py-2 text-body flex flex-col justify-center">
                  <div className="text-text-muted text-xs mb-0.5">{psu.name}</div>
                  <div className="font-mono text-text-primary whitespace-nowrap">{psu.amps.toFixed(2)}A · {psu.volts.toFixed(0)}V</div>
                </div>
              ))}
              {p.psu.length === 2 && (() => {
                const w = p.psu.map(x => x.amps * x.volts)
                const bal = Math.max(...w) > 0 ? Math.min(...w) / Math.max(...w) : 0
                const c = bal >= 0.8 ? 'text-accent' : bal >= 0.5 ? 'text-yellow-400' : 'text-red-400'
                return (
                  <div className="rounded-lg border border-border/60 bg-background/30 px-3 py-2 text-body flex flex-col justify-center col-span-2 @md:col-span-1" title={t('psuBalanceHint')}>
                    <div className="text-text-muted text-xs mb-0.5">{t('psuBalance')}</div>
                    <div className={`font-mono ${c}`}>{Math.round(bal * 100)}%</div>
                  </div>
                )
              })()}
            </div>
          )}

          {/* Energy and cost: hour / day / month / year. No price on the Site page — only kWh. */}
          <div className="flex-1 flex flex-col border-t border-border/40 pt-3">
            <div className="text-text-muted text-xs mb-2 flex items-center justify-between gap-2">
              <span>{p.price ? t('estimatedCost') : t('energy')}</span>
              <span className="text-xs text-text-muted">{p.price ? t('perKWh', { price: money(p.price, p.currency) }) : t('noPrice')}</span>
            </div>
            {/* one value per tile: a row of energy, and with a price — a row of cost under it */}
            {[{ key: 'kwh', show: true }, { key: 'cost', show: !!p.price }].filter(x => x.show).map(row => (
              <div key={row.key} className="flex-1 grid grid-cols-2 @md:grid-cols-4 gap-2 font-mono mb-2 last:mb-0">
                {hours.map(r => {
                  const e = (p.watts / 1000) * r.h
                  return (
                    <div key={r.key} className="rounded-lg border border-border/60 bg-background/30 px-3 py-2 flex flex-col justify-center">
                      <div className="text-text-muted text-xs mb-0.5 font-sans">{r.label}</div>
                      <div className="text-text-primary text-body whitespace-nowrap">{row.key === 'cost' ? money(e * (p.price ?? 0), p.currency) : `${kwh(e)} ${t('unit')}`}</div>
                    </div>
                  )
                })}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
