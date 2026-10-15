'use client'

import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import InfoHint from '@/components/InfoHint'
import { Wind, Gauge, AlertTriangle, Loader2, Zap } from 'lucide-react'

interface FanReading { name: string; rpm: number; status: string }

// the server has 12 rotors in 6 modules: FAN MOD 1..6, each with an A and a B rotor.
// Split visually: A (front) on the left, B (rear) on the right. Inside — ordered
// by module number 1..6.
function splitFans(fans: FanReading[]): { a: FanReading[]; b: FanReading[] } {
  const a: FanReading[] = []
  const b: FanReading[] = []
  for (const f of fans) {
    // Name format: "FAN MOD 1A RPM", "FAN MOD 6B RPM", etc.
    const m = f.name.match(/(\d+)([AB])/)
    if (!m) { a.push(f); continue }
    if (m[2] === 'B') b.push(f); else a.push(f)
  }
  // Sort by module number so 1A..6A and 1B..6B come in order.
  const byModule = (x: FanReading, y: FanReading) => {
    const mx = parseInt(x.name.match(/(\d+)/)?.[1] ?? '0', 10)
    const my = parseInt(y.name.match(/(\d+)/)?.[1] ?? '0', 10)
    return mx - my
  }
  return { a: a.sort(byModule), b: b.sort(byModule) }
}

// A shorter name for the UI: "FAN MOD 1A RPM" -> "MOD 1A"
function shortName(name: string): string {
  const m = name.match(/(\d+[AB])/)
  return m ? `MOD ${m[1]}` : name
}

function rpmColor(rpm: number): string {
  if (rpm >= 10000) return 'text-red-400'
  if (rpm >= 7000)  return 'text-yellow-400'
  return 'text-text-primary'
}

function FanBlades({ stopped }: { stopped?: boolean }) {
  const c = stopped ? '#8b949e' : 'currentColor'
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="1.5" fill={c} />
      <path d="M12 10.5C12 6 10 3 7 3c-1.5 0-2.5 1-2.5 2.5C4.5 8 7.5 10.5 12 10.5z" />
      <path d="M13.5 12c4.5 0 7.5-2 7.5-5 0-1.5-1-2.5-2.5-2.5C16 4.5 13.5 7.5 13.5 12z" />
      <path d="M12 13.5c0 4.5 2 7.5 5 7.5 1.5 0 2.5-1 2.5-2.5 0-2.5-3-5-7.5-5z" />
      <path d="M10.5 12c-4.5 0-7.5 2-7.5 5 0 1.5 1 2.5 2.5 2.5 2.5 0 5-3 5-7.5z" />
    </svg>
  )
}

function FanIcon({ rpm }: { rpm: number }) {
  if (!rpm || rpm < 100) return <FanBlades stopped />
  const duration = Math.max(0.4, 6000 / rpm)
  return (
    <span
      className="inline-block"
      style={{ animation: `spin ${duration}s linear infinite`, transformOrigin: 'center' }}
    >
      <FanBlades />
    </span>
  )
}

function FanCell({ f }: { f: FanReading }) {
  return (
    <div className="flex items-center justify-between text-xs py-1 border-b border-border/40 last:border-b-0">
      <span className={`flex items-center gap-1.5 ${rpmColor(f.rpm)}`}>
        <FanIcon rpm={f.rpm} />
        <span className="text-text-muted font-mono">{shortName(f.name)}</span>
      </span>
      <span className={`font-mono ${rpmColor(f.rpm)}`}>
        {f.rpm.toLocaleString()}
      </span>
    </div>
  )
}

// =============================================================================
// Fan speed control — compact. An Auto pill + segmented % buttons in one row.
// 20/30% with a warning icon (overheating risk).
// =============================================================================

const PRESETS = [20, 30, 40, 50, 60, 70, 80, 90, 100] as const

function FanSpeedControl() {
  const t = useTranslations('dashboard.fans')
  const tCommon = useTranslations('common')
  const [busy, setBusy] = useState<'auto' | number | null>(null)
  const [lastSet, setLastSet] = useState<{ mode: 'auto' | 'manual'; percent?: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  const callAPI = async (body: { action: 'auto' } | { action: 'manual'; percent: number }) => {
    setError(null)
    try {
      const res = await fetch('/api/hardware/fan-speed', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) { setError(j.error ?? res.statusText); return false }
      if (body.action === 'auto') setLastSet({ mode: 'auto' })
      else setLastSet({ mode: 'manual', percent: body.percent })
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  const setAuto = async () => {
    setBusy('auto')
    try { await callAPI({ action: 'auto' }) } finally { setBusy(null) }
  }

  const setPercent = async (p: number) => {
    if (p <= 30) {
      const ok = confirm(t('confirmSlow', { p }))
      if (!ok) return
    }
    setBusy(p)
    try { await callAPI({ action: 'manual', percent: p }) } finally { setBusy(null) }
  }

  return (
    <div className="mt-3 pt-3 border-t border-border">
      <div className="flex items-center gap-2 mb-2">
        <Gauge size={11} className="text-text-muted" />
        <span className="text-text-muted text-xs font-medium uppercase tracking-wide">{t('fanSpeed')}</span>
        {lastSet && (
          <span className="text-xs text-accent">
            · {lastSet.mode === 'auto' ? t('auto').toLowerCase() : `${lastSet.percent}%`}
          </span>
        )}
        {error && (
          <span className="text-xs text-red-400 flex items-center gap-1 ml-auto">
            <AlertTriangle size={10} /> {error}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={setAuto}
          disabled={busy !== null}
          className="px-2 py-1 text-xs rounded border border-accent/30 bg-accent/10 text-accent hover:bg-accent/20 disabled:opacity-50 transition-colors flex items-center gap-1 font-medium"
          title={t('autoTitle')}
        >
          {busy === 'auto' ? <Loader2 size={10} className="animate-spin" /> : <Zap size={10} />}
          {t('auto')}
        </button>

        <div className="flex rounded border border-border overflow-hidden divide-x divide-border">
          {PRESETS.map(p => {
            const dangerous = p <= 30
            const active = lastSet?.mode === 'manual' && lastSet.percent === p
            return (
              <button
                key={p}
                type="button"
                onClick={() => setPercent(p)}
                disabled={busy !== null}
                className={`px-2 py-1 text-xs font-mono transition-colors disabled:opacity-50 flex items-center gap-0.5 ${
                  active
                    ? 'bg-secondary/15 text-secondary'
                    : dangerous
                      ? 'text-yellow-400 hover:bg-yellow-500/10'
                      : 'text-text-primary hover:bg-hover/5'
                }`}
                title={dangerous ? t('lockAtRisk', { p }) : t('lockAt', { p })}
              >
                {busy === p && <Loader2 size={10} className="animate-spin" />}
                {p}
              </button>
            )
          })}
          <span className="px-1.5 py-1 text-xs text-text-muted bg-background">%</span>
        </div>
      </div>
    </div>
  )
}

export default function FansCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.fans')
  const status = useAggEntry<{
    temperatures: { name: string; celsius: number; status: string }[]
    fans: FanReading[]
  }>('ipmi.thermal')

  const fans = status.data?.fans ?? null
  const loading = status.loading

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4 h-32 flex items-center justify-center">
        <span className="text-text-muted text-xs">{t('loading')}</span>
      </div>
    )
  }

  if (!fans || fans.length === 0) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-2">
          <Wind size={16} className="ic-air" />
          <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        </div>
        <div className="text-xs text-text-muted py-4 text-center">
          {t('noData')}
        </div>
      </div>
    )
  }

  const { a, b } = splitFans(fans)

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Wind size={16} className="ic-air" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
        <InfoHint text={tuH('hint.fans')} />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <div className="text-text-muted text-xs mb-1.5 flex items-center gap-1">
            <span className="w-1 h-1 rounded-full bg-accent"></span>
            {t('sectionAFront')}
          </div>
          <div>
            {a.map(f => <FanCell key={f.name} f={f} />)}
          </div>
        </div>
        <div>
          <div className="text-text-muted text-xs mb-1.5 flex items-center gap-1">
            <span className="w-1 h-1 rounded-full bg-secondary"></span>
            {t('sectionBRear')}
          </div>
          <div>
            {b.map(f => <FanCell key={f.name} f={f} />)}
          </div>
        </div>
      </div>

      <FanSpeedControl />
    </div>
  )
}
