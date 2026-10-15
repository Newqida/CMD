'use client'

import InfoHint from '@/components/InfoHint'
import { Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAgg } from '@/lib/useAgg'
import { pick } from '@/lib/agg'

interface Cost { EUR: number; PLN: number }
interface PowerData {
  configured: boolean
  watts: number
  psu: { name: string; amps: number; volts: number }[]
  status: string
  costPerHour: Cost
  costPerDay: Cost
  costPerMonth: Cost
  costPerYear: Cost
  price: { EUR_kWh: number; PLN_kWh: number }
  error: string | null
}

// Пороги общие для 2× 717W сервер PSU — типичное потребление 180-250W,
// >400W = всплеск (бэкап, сборка и тяжёлые сервисы одновременно).
function wattsColor(w: number): string {
  if (w >= 400) return 'text-red-400'
  if (w >= 300) return 'text-yellow-400'
  return 'text-accent'
}
function wattsBar(w: number): string {
  if (w >= 400) return 'bg-red-400'
  if (w >= 300) return 'bg-yellow-400'
  return 'bg-accent'
}

function fmtEur(v: number) { return `€${v.toFixed(2)}` }
function fmtPln(v: number) { return `${v.toFixed(2)} zł` }

export default function PowerCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.power')
  const { snap } = useAgg('slow')
  const entry = snap ? pick<PowerData>(snap, 'slow.power') : null
  const p = entry?.data

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Zap size={16} className="ic-power" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {t('title')}
        </span>
        <InfoHint text={tuH('hint.power')} />
        <span className="ml-auto flex items-center gap-3">
          {p?.error && (
            <span className="text-[0.6875rem] text-yellow-400" title={p.error}>{t('error')}</span>
          )}
        </span>
      </div>

      {!p && (
        <div className="text-xs text-text-muted py-6 text-center">{t('loading')}</div>
      )}

      {p && !p.configured && (
        <div className="text-xs text-text-muted py-6 text-center">
          {t('notConfigured')}
        </div>
      )}

      {p && p.configured && p.watts > 0 && (
        <>
          {/* Current draw */}
          <div className="mb-3">
            <div className="flex items-baseline justify-between mb-1">
              <span className="text-text-muted text-xs">{t('currentDraw')}</span>
              <span className={`text-2xl font-mono font-semibold ${wattsColor(p.watts)}`}>
                {p.watts}<span className="text-base ml-1">W</span>
              </span>
            </div>
            <div className="w-full bg-background rounded-full h-1.5">
              <div
                className={`${wattsBar(p.watts)} h-1.5 rounded-full transition-all duration-500`}
                style={{ width: `${Math.min((p.watts / 500) * 100, 100)}%` }}
              />
            </div>
          </div>

          {/* PSU breakdown + баланс (меньший БП / больший; ~0% — один БП не работает) */}
          {p.psu.length > 0 && (
            <div className="grid grid-cols-3 gap-2 mb-3">
              {p.psu.map(psu => (
                <div key={psu.name} className="bg-background/50 rounded px-2 py-1.5 text-xs">
                  <div className="text-text-muted text-[0.6875rem] mb-0.5">{psu.name}</div>
                  <div className="font-mono text-text-primary">
                    {psu.amps.toFixed(2)}A · {psu.volts.toFixed(0)}V
                  </div>
                </div>
              ))}
              {p.psu.length === 2 && (() => {
                const w = p.psu.map(x => x.amps * x.volts)
                const bal = Math.max(...w) > 0 ? Math.min(...w) / Math.max(...w) : 0
                const tone = bal >= 0.8 ? 'text-accent' : bal >= 0.5 ? 'text-yellow-400' : 'text-red-400'
                return (
                  <div className="bg-background/50 rounded px-2 py-1.5 text-xs" title={t('psuBalanceHint')}>
                    <div className="text-text-muted text-[0.6875rem] mb-0.5">{t('psuBalance')}</div>
                    <div className={`font-mono ${tone}`}>{Math.round(bal * 100)}%</div>
                  </div>
                )
              })()}
            </div>
          )}

          {/* Cost breakdown — 4 rows: hour/day/month/year × EUR+PLN */}
          <div className="border-t border-border/40 pt-3">
            <div className="text-text-muted text-[0.6875rem] uppercase tracking-wide mb-2 flex items-center justify-between">
              <span>{t('estimatedCost')}</span>
              <span className="normal-case text-text-muted/60">
                {t('perKWh', { eur: p.price.EUR_kWh.toFixed(2), pln: p.price.PLN_kWh.toFixed(2) })}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2 text-xs font-mono">
              {[
                { key: 'hour',  label: t('hour'),  v: p.costPerHour },
                { key: 'day',   label: t('day'),   v: p.costPerDay },
                { key: 'month', label: t('month'), v: p.costPerMonth },
                { key: 'year',  label: t('year'),  v: p.costPerYear },
              ].map(r => (
                <div key={r.key} className="bg-background/50 rounded px-2 py-1.5">
                  <div className="text-text-muted text-[0.6875rem] mb-0.5">{r.label}</div>
                  <div className="text-text-primary">{fmtEur(r.v.EUR)}</div>
                  <div className="text-text-muted">{fmtPln(r.v.PLN)}</div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
