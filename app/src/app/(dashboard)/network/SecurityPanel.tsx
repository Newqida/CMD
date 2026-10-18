'use client'

// Network → security: everything about bans and jails (fail2ban) + what the gateway firewall dropped.
// Data — the slow.security collector (fail2ban_exporter + Loki gw_fail2ban / gw_firewall).
// The fail2ban summary used to live on the Dashboard — it was moved here.

import { ShieldAlert, ShieldCheck, Ban, Flame } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import { GrafanaLink } from '@/components/dashboard/SectionHeader'
import type { SecuritySnapshot, Offender } from '@/lib/collect/collectors/network'

const MONO = { fontFamily: 'var(--font-jetbrains), monospace' }

function dur(sec: number | null): string {
  if (sec === null) return '—'
  if (sec >= 86400) return `${Math.round(sec / 86400)}d`
  if (sec >= 3600) return `${Math.round(sec / 3600)}h`
  return `${Math.round(sec / 60)}m`
}

function ago(ts: number): string {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

function Kpi({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: string; tone: string }) {
  return (
    <div className="rounded-xl px-4 py-3" style={{ background: 'rgb(var(--hover) / 0.03)', border: '1px solid rgb(var(--hover) / 0.07)' }}>
      <div className="lg-mono text-body flex items-center gap-1.5">{icon}{label}</div>
      <div className="text-2xl mt-1 tabular-nums transition-colors duration-500" style={{ ...MONO, color: tone }}>{value}</div>
    </div>
  )
}

function OffenderList({ rows, empty }: { rows: Offender[]; empty: string }) {
  if (rows.length === 0) return <div className="text-body text-text-muted">{empty}</div>
  const max = Math.max(1, ...rows.map(r => r.count))
  return (
    <div className="space-y-1.5">
      {rows.map(r => (
        <div key={r.ip} className="text-body">
          <div className="flex items-baseline gap-2">
            <span className="text-text-primary truncate" style={MONO} title={r.ip}>{r.ip}</span>
            <span className="text-text-muted">{r.country}</span>
            <span className="text-text-muted truncate flex-1" title={r.org}>{r.org}</span>
            <span className="tabular-nums text-rose-300" style={MONO}>{r.count}</span>
          </div>
          <div className="h-[3px] rounded-full mt-0.5" style={{ background: 'rgb(var(--hover) / 0.06)' }}>
            <div className="h-[3px] rounded-full w-full origin-left transition-transform duration-300 " style={{ transform: `scaleX(${Math.min(1, ((r.count / max) * 100) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)', background: 'linear-gradient(90deg, rgb(var(--c-bad) / 0.7), rgb(var(--c-bad)))' }} />
          </div>
        </div>
      ))}
    </div>
  )
}

const ACTION_TONE: Record<string, string> = {
  ban: 'rgb(var(--c-bad))', restore_ban: 'rgb(var(--c-bad))', increase_ban: 'rgb(var(--c-bad))', unban: 'rgb(var(--c-ok))', found: 'rgb(var(--c-warn))',
}

export default function SecurityPanel() {
  const t = useTranslations('network.security')
  const status = useAggEntry<SecuritySnapshot>('slow.security')
  const s = status.data && 'fail2ban' in status.data ? status.data : null

  const bannedNow = s ? s.fail2ban.jails.reduce((a, j) => a + j.bannedNow, 0) : 0
  const failedNow = s ? s.fail2ban.jails.reduce((a, j) => a + j.failedNow, 0) : 0
  const fwTotal = s ? s.firewall.last24h.reduce((a, f) => a + f.count, 0) : 0
  const calm = bannedNow === 0 && failedNow === 0

  return (
    <section className="glass-card rounded-2xl p-5">
      <div className="flex items-center gap-3 mb-4">
        {calm
          ? <ShieldCheck size={16} style={{ color: 'var(--lg-tertiary)' }} />
          : <ShieldAlert size={16} className="text-rose-400 motion-safe:animate-pulse" />}
        <h3 className="text-text-primary text-sm font-medium uppercase tracking-wide">{t('title')}</h3>
        <span className="ml-auto flex items-center gap-3">
          <DataStatus status={status} compact />
          <GrafanaLink dashboard="gateway" />
        </span>
      </div>

      {!s ? (
        <div className="text-body text-text-muted py-8 text-center">{status.error ?? t('loading')}</div>
      ) : (
        <div className="space-y-5">
          {!s.fail2ban.up && <div className="text-body text-rose-300">{t('exporterDown')}</div>}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Kpi icon={<Ban size={11} />} label={t('bannedNow')} value={String(bannedNow)} tone={bannedNow > 0 ? 'rgb(var(--c-bad))' : 'var(--lg-tertiary)'} />
            <Kpi icon={<ShieldAlert size={11} />} label={t('failedNow')} value={String(failedNow)} tone={failedNow > 0 ? 'rgb(var(--c-warn))' : 'var(--lg-tertiary)'} />
            <Kpi icon={<Ban size={11} />} label={t('bans7d')} value={String(s.fail2ban.bans7d)} tone="var(--lg-primary-dim)" />
            <Kpi icon={<Flame size={11} />} label={t('fwDrops')} value={fwTotal.toLocaleString('ru-RU')} tone="var(--lg-primary-dim)" />
          </div>

          <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
            {/* Jails */}
            <div className="xl:col-span-1">
              <div className="lg-mono text-body mb-2">{t('jails')}</div>
              <div className="space-y-2">
                {s.fail2ban.jails.map(j => (
                  <div key={j.jail} className="rounded-lg px-3 py-2" style={{ background: 'rgb(var(--hover) / 0.03)', border: `1px solid ${j.bannedNow > 0 ? 'rgba(251,113,133,0.4)' : 'rgb(var(--hover) / 0.07)'}` }}>
                    <div className="flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${j.bannedNow > 0 ? 'bg-rose-400 motion-safe:animate-pulse' : ''}`} style={j.bannedNow > 0 ? undefined : { background: 'var(--lg-tertiary)' }} />
                      <span className="text-body text-text-primary" style={MONO}>{j.jail}</span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-x-3 text-body">
                      <span className="text-text-muted">{t('banned')}</span>
                      <span className="text-right tabular-nums text-text-primary" style={MONO}>{j.bannedNow} / {j.bannedTotal}</span>
                      <span className="text-text-muted">{t('failed')}</span>
                      <span className="text-right tabular-nums text-text-primary" style={MONO}>{j.failedNow} / {j.failedTotal}</span>
                    </div>
                    {j.maxRetries !== null && (
                      <div className="mt-1 text-body text-text-muted">
                        {t('policyValue', { retries: j.maxRetries, find: dur(j.findTimeSec), ban: dur(j.banTimeSec) })}
                      </div>
                    )}
                  </div>
                ))}
                {s.firewall.last24h.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {s.firewall.last24h.map(f => (
                      <span key={f.event} className="text-body rounded px-1.5 py-0.5" style={{ ...MONO, background: 'rgba(0,219,231,0.08)', color: 'var(--lg-primary-dim)' }}>
                        {t.has(`fw_${f.event}`) ? t(`fw_${f.event}`) : f.event} {f.count}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Latest events */}
            <div>
              <div className="lg-mono text-body mb-2">{t('events')}</div>
              {s.fail2ban.events.length === 0 ? (
                <div className="text-body text-text-muted">{t('noEvents')}</div>
              ) : (
                <div className="space-y-1">
                  {s.fail2ban.events.map((e, i) => (
                    <div key={`${e.ts}-${i}`} className="flex items-baseline gap-2 text-body">
                      <span className="w-8 text-right tabular-nums text-text-muted" style={MONO}>{ago(e.ts)}</span>
                      <span className="w-[86px] truncate" style={{ ...MONO, color: ACTION_TONE[e.action] ?? 'rgb(var(--text-muted))' }}>
                        {t.has(`act_${e.action}`) ? t(`act_${e.action}`) : e.action}
                      </span>
                      <span className="text-text-primary truncate" style={MONO} title={e.ip}>{e.ip}</span>
                      <span className="text-text-muted">{e.country}</span>
                      <span className="text-text-muted truncate flex-1" title={e.org}>{e.org}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Offenders */}
            <div className="space-y-4">
              <div>
                <div className="lg-mono text-body mb-2">{t('offenders')}</div>
                <OffenderList rows={s.fail2ban.offenders7d} empty={t('noOffenders')} />
              </div>
              {s.firewall.topBanned7d.length > 0 && (
                <div>
                  <div className="lg-mono text-body mb-2">{t('fwBanned')}</div>
                  <OffenderList rows={s.firewall.topBanned7d} empty={t('noOffenders')} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  )
}
