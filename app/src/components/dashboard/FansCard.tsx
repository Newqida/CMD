'use client'
import { useRole } from '@/hooks/useRole'

import Link from 'next/link'
import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useServer, useServerEntry } from './ServerContext'
import InfoHint from '@/components/InfoHint'
import type { FanControl } from '@/lib/fanControl'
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

function FanBlades({ stopped, size = 12 }: { stopped?: boolean; size?: number }) {
  const c = stopped ? 'rgb(var(--text-muted))' : 'currentColor'
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={c} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="1.5" fill={c} />
      <path d="M12 10.5C12 6 10 3 7 3c-1.5 0-2.5 1-2.5 2.5C4.5 8 7.5 10.5 12 10.5z" />
      <path d="M13.5 12c4.5 0 7.5-2 7.5-5 0-1.5-1-2.5-2.5-2.5C16 4.5 13.5 7.5 13.5 12z" />
      <path d="M12 13.5c0 4.5 2 7.5 5 7.5 1.5 0 2.5-1 2.5-2.5 0-2.5-3-5-7.5-5z" />
      <path d="M10.5 12c-4.5 0-7.5 2-7.5 5 0 1.5 1 2.5 2.5 2.5 2.5 0 5-3 5-7.5z" />
    </svg>
  )
}

function FanIcon({ rpm, size }: { rpm: number; size?: number }) {
  if (!rpm || rpm < 100) return <FanBlades stopped size={size} />
  const duration = Math.max(0.4, 6000 / rpm)
  return (
    <span
      className="inline-block"
      style={{ animation: `spin ${duration}s linear infinite`, transformOrigin: 'center' }}
    >
      <FanBlades size={size} />
    </span>
  )
}

// large — the card has no speed control below, the readings take its place
function FanCell({ f, large }: { f: FanReading; large?: boolean }) {
  // the site's language, not the browser's: the server renders this too
  const locale = useLocale()
  return (
    <div className={`flex items-center justify-between gap-2 border-b border-border/40 last:border-b-0 text-body ${large ? 'flex-1 py-2' : 'py-1'}`}>
      <span className={`flex items-center gap-1.5 ${rpmColor(f.rpm)}`}>
        <FanIcon rpm={f.rpm} size={large ? 15 : 12} />
        <span className="text-text-muted font-mono text-xs">{shortName(f.name)}</span>
      </span>
      <span className={`font-mono whitespace-nowrap ${rpmColor(f.rpm)}`}>
        {f.rpm.toLocaleString(locale)} <span className="text-text-muted text-xs">rpm</span>
      </span>
    </div>
  )
}

// =============================================================================
// Fan speed control — compact. An Auto pill + segmented % buttons in one row.
// 20/30% with a warning icon (overheating risk).
// =============================================================================

const PRESETS = [20, 30, 40, 50, 60, 70, 80, 90, 100] as const

/** active — the percentage held, 0 — automatic, null — not known */
function SpeedButtons({ active, busy, onSet }: { active: number | null; busy: number | null; onSet: (percent: number) => void }) {
  const t = useTranslations('dashboard.fans')
  const press = (p: number) => { if (p === 0 || p > 30 || confirm(t('confirmSlow', { p }))) onSet(p) }
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" onClick={() => press(0)} disabled={busy !== null} aria-pressed={active === 0} title={t('autoTitle')}
        className={`px-2 py-1 text-body rounded-sm border disabled:opacity-50 transition-colors flex items-center gap-1 ${active === null || active === 0 ? 'border-accent/30 bg-accent/10 text-accent hover:bg-accent/20' : 'border-border text-text-muted hover:text-text-primary'}`}>
        {busy === 0 ? <Loader2 size={12} className="animate-spin" /> : <Zap size={12} />}
        {t('auto')}
      </button>
      <div className="flex rounded-sm border border-border overflow-hidden divide-x divide-border">
        {PRESETS.map(p => {
          const dangerous = p <= 30
          return (
            <button key={p} type="button" onClick={() => press(p)} disabled={busy !== null} aria-pressed={active === p} title={dangerous ? t('lockAtRisk', { p }) : t('lockAt', { p })}
              className={`px-2 py-1 text-body font-mono transition-colors disabled:opacity-50 flex items-center gap-0.5 ${
                active === p ? 'bg-secondary/15 text-secondary' : dangerous ? 'text-yellow-400 hover:bg-yellow-500/10' : 'text-text-primary hover:bg-hover/5'}`}>
              {busy === p && <Loader2 size={12} className="animate-spin" />}
              {p}
            </button>
          )
        })}
        <span className="px-1.5 py-1 text-xs text-text-muted bg-background">%</span>
      </div>
    </div>
  )
}

const BOX = 'mt-3 pt-3 border-t border-border'

/** The hub's own Proxmox host, over SSH (cc-host-cmd). */
function HostFans() {
  const { isAdmin } = useRole()   // fan speed is set by admins only
  const t = useTranslations('dashboard.fans')
  const [busy, setBusy] = useState<number | null>(null)
  const [held, setHeld] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  const set = async (percent: number) => {
    setBusy(percent)
    setError(null)
    const res = await fetch('/api/hardware/fan-speed', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(percent === 0 ? { action: 'auto' } : { action: 'manual', percent }),
    }).catch(() => null)
    const j = await res?.json().catch(() => ({})) as { error?: string } | undefined
    if (res?.ok) setHeld(percent)
    else setError(j?.error ?? t('state.error'))
    setBusy(null)
  }

  return (
    <div className={BOX}>
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <Gauge size={12} className="text-text-muted" />
        <span className="text-text-muted text-xs">{t('fanSpeed')}</span>
        {held !== null && <span className="text-body text-accent">· {held === 0 ? t('auto').toLowerCase() : `${held}%`}</span>}
        {error && <span className="text-body text-red-400 flex items-center gap-1 ml-auto"><AlertTriangle size={12} /> {error}</span>}
      </div>
      {isAdmin && <SpeedButtons active={held} busy={busy} onSet={(p) => void set(p)} />}
    </div>
  )
}

const TROUBLE = ['hot', 'not-allowed', 'unsupported', 'refused', 'error', 'old', 'silent'] as const

/** Any other server, through its iDRAC / iLO / BMC: the switch, and the speed while it is on (lib/fanControl.ts). */
function BmcFans({ server, told }: { server: string; told: FanControl }) {
  const t = useTranslations('dashboard.fans')
  const [busy, setBusy] = useState<number | null>(null)
  const [own, setOwn] = useState<FanControl | null>(null)
  const [failed, setFailed] = useState(false)
  // what was just asked for stands until the page has heard of it
  const fans = own && own.set > told.set ? own : told
  const trouble = TROUBLE.find((x) => x === fans.state)

  const ask = async (body: { on: false } | { on: true; percent: number }) => {
    setBusy(body.on ? body.percent : -1)
    setFailed(false)
    const res = await fetch(`/api/servers/${encodeURIComponent(server)}/fans`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
    const j = res?.ok ? await res.json().catch(() => null) as { fans: FanControl } | null : null
    if (j) setOwn(j.fans)
    else setFailed(true)
    setBusy(null)
  }

  if (fans.state === 'no-source') return (
    <p className={`${BOX} text-xs text-text-muted`}>{t('noSource')} <Link href="/settings?tab=sources" className="text-accent hover:underline whitespace-nowrap">{t('toSources')}</Link></p>
  )
  const running = fans.state === 'auto' || fans.state === 'manual' || fans.state === 'waiting'
  return (
    <div className={BOX}>
      <div className="flex items-center gap-2 flex-wrap">
        <Gauge size={12} className="text-text-muted" />
        <span className="text-text-muted text-xs">{t('control')}</span>
        <InfoHint text={t('controlHint')} />
        {running && (
          <span className={`text-xs ${fans.state === 'waiting' ? 'text-text-muted' : 'text-accent'}`}>
            {fans.state === 'waiting' ? t('waiting') : fans.state === 'auto' ? t('auto').toLowerCase() : fans.floor ? t('floor', { p: fans.percent }) : `${fans.percent}%`}
          </span>
        )}
        <button type="button" role="switch" aria-checked={fans.on} aria-label={t('control')} disabled={busy !== null}
          onClick={() => void ask(fans.on ? { on: false } : { on: true, percent: 0 })}
          className={`ml-auto relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50 ${fans.on ? 'bg-accent/30 border-accent/50' : 'bg-background border-border'}`}>
          <span className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${fans.on ? 'left-[18px] bg-accent' : 'left-0.5 bg-text-muted'}`} />
        </button>
      </div>
      {fans.on && !['unsupported', 'not-allowed', 'old'].includes(fans.state) && (
        <div className="mt-2"><SpeedButtons active={fans.percent} busy={busy} onSet={(percent) => void ask({ on: true, percent })} /></div>
      )}
      {trouble && (
        <p className={`mt-2 text-xs flex items-start gap-1.5 ${trouble === 'hot' ? 'text-red-400' : 'text-warn'}`}>
          <AlertTriangle size={12} className="mt-0.5 shrink-0" />
          <span className="min-w-0">
            {t(`state.${trouble}`, { name: fans.collector })}
            {trouble === 'not-allowed' && <> <code className="font-mono text-text-primary">cmd-agent fans on</code></>}
            {trouble === 'old' && <> <code className="font-mono text-text-primary">/usr/local/bin/cmd-agent-update</code></>}
            {fans.detail && <span className="block text-text-muted font-mono break-words">{fans.detail}</span>}
          </span>
        </p>
      )}
      {failed && <p className="mt-2 text-xs text-red-400">{t('state.failed')}</p>}
    </div>
  )
}

export default function FansCard() {
  const tuH = useTranslations('ui')
  const t = useTranslations('dashboard.fans')
  const { status, data } = useServerEntry<{
    temperatures: { name: string; celsius: number; status: string }[]
    fans: FanReading[]
  }>('ipmi.thermal')
  // speed control only for the Proxmox host server with fan control set up on the Site page (rack → fanControl)
  const { current } = useServer()
  const own = !!current?.isHost && !!current?.fanControl
  const { isAdmin } = useRole()
  // an agent's server: through its management controller, for an admin who may act on that server
  const bmc = isAdmin ? current?.fans : undefined
  const control = own || !!bmc?.on

  const fans = data?.fans ?? null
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
          <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        </div>
        <div className="text-xs text-text-muted py-4 text-center">
          {t('noData')}
        </div>
      </div>
    )
  }

  const split = splitFans(fans)
  const ab = split.b.length > 0
  const half = Math.ceil(fans.length / 2)
  // two columns: Dell-style A/B rotors (front / rear) side by side, any other naming — the list split in two
  const columns = ab ? [split.a, split.b] : [fans.slice(0, half), fans.slice(half)]

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col">
      <div className="flex items-center gap-2 mb-3">
        <Wind size={16} className="ic-air" />
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <InfoHint text={tuH('hint.fans')} />
      </div>

      {/* the rows share the height of the card, which its neighbours decide */}
      <div className="flex-1 flex flex-col justify-center">
      <div className={`grid grid-cols-2 gap-x-6 gap-y-3 ${control ? '' : 'flex-1'}`}>
        {columns.map((list, i) => (
          <div key={i} className="flex flex-col min-w-0">
            {list.map(f => <FanCell key={f.name} f={f} large={!control} />)}
          </div>
        ))}
      </div>

      {own ? <HostFans /> : bmc && current && <BmcFans server={current.device} told={bmc} />}
      </div>
    </div>
  )
}
