'use client'

// The "Monitoring" block of a device page: its ICMP check (CMD pings the address from the hub, lib/pinger.ts)
// and the CMD alert rules made for it. Editors set the check and add ready-made rules; viewers only see them.
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { Activity, BellPlus, CircleDot, Trash2 } from 'lucide-react'
import { useAggEntry } from '@/lib/useAggEntry'
import { call } from './api'
import type { AlertRule, CmdAlertsSnapshot } from '@/lib/alertRules'

interface Probe { job: string; target: string; ok: boolean; durationSec: number | null; avail24h: number | null; sinceSec?: number | null }
interface IcmpProbe { deviceId: number; device: string; target: string }

const INPUT = 'bg-background border border-border rounded-sm px-2 py-1 text-body text-text-primary w-44'
const BTN = 'inline-flex items-center gap-1 px-2 py-1 text-xs rounded-sm border border-border text-text-muted hover:text-text-primary disabled:opacity-40'

// ready-made rules for one device; {t} is the ICMP target
const PRESETS = [
  { key: 'down', query: 'probe_success{job="blackbox-icmp-cmd",instance="{t}"}', op: '==', threshold: 0, forSec: 120, severity: 'critical' },
  { key: 'slow', query: 'probe_duration_seconds{job="blackbox-icmp-cmd",instance="{t}"} * 1000', op: '>', threshold: 100, forSec: 300, severity: 'warning' },
] as const

export default function DeviceMonitoring({ device, ips, canEdit, onCheck }: { device: { id: number; name: string }; ips: string[]; canEdit: boolean; onCheck: () => void }) {
  const t = useTranslations('registry.mon')
  const own = useAggEntry<{ probes: Probe[] }>('normal.pings').data?.probes ?? []
  const others = useAggEntry<{ probes: Probe[] }>('normal.probes').data?.probes ?? []
  const probes = [...own, ...others]
  const live = useAggEntry<CmdAlertsSnapshot>('normal.cmdAlerts').data
  const [mine, setMine] = useState<IcmpProbe | null | undefined>(undefined)
  const [rules, setRules] = useState<AlertRule[]>([])
  const [target, setTarget] = useState('')
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    fetch('/api/probes', { cache: 'no-store' }).then((r) => r.json()).then((j: { probes?: IcmpProbe[] }) => {
      const p = j.probes?.find((x) => x.deviceId === device.id) ?? null
      setMine(p); setTarget(p?.target ?? ips[0] ?? '')
    }).catch(() => setMine(null))
    fetch('/api/alerts/rules', { cache: 'no-store' }).then((r) => r.json()).then((j: { rules?: AlertRule[] }) => setRules(j.rules ?? [])).catch(() => {})
  }, [device.id, ips.join(' ')]) // eslint-disable-line react-hooks/exhaustive-deps -- the list is rebuilt on every parent render

  const setCheck = async (value: string | null) => {
    setMsg(null)
    const r = await call<{ probes: IcmpProbe[] }>('PUT', '/api/probes', { deviceId: device.id, target: value })
    if (!r.ok) { setMsg(r.error); return }
    setMine(r.data.probes.find((x) => x.deviceId === device.id) ?? null)
    setMsg(value ? t('checkSaved') : t('checkRemoved'))
    onCheck()
  }
  const saveRules = async (next: AlertRule[]) => {
    const r = await call<{ rules: AlertRule[] }>('PUT', '/api/alerts/rules', { rules: next })
    if (!r.ok) { setMsg(r.error); return }
    setRules(r.data.rules)
  }
  const addPreset = (p: (typeof PRESETS)[number]) => {
    if (!mine) return
    const rule: AlertRule = {
      id: '', name: t(`preset.${p.key}`, { device: device.name }), query: p.query.replace('{t}', mine.target),
      op: p.op, threshold: p.threshold, forSec: p.forSec, severity: p.severity, enabled: true, topic: 'availability', deviceId: device.id,
    }
    void saveRules([...rules, rule])
  }

  // our own check, or any other blackbox ICMP job that already pings one of the device's addresses
  const state = probes.find((p) => p.job === 'blackbox-icmp-cmd' && p.target === mine?.target)
    ?? probes.find((p) => p.job.startsWith('blackbox-icmp') && (ips.includes(p.target) || p.target === mine?.target))
  const deviceRules = rules.filter((r) => r.deviceId === device.id || (mine && r.query.includes(`"${mine.target}"`)))
  const status = (id: string) => live?.rules.find((s) => s.id === id)?.state ?? 'inactive'

  // the figure is told together with the time it is for: a check of ten minutes knows nothing of a day
  const availText = (share: number, since?: number | null) => {
    const v = (share * 100).toFixed(1)
    if (!since || since >= 23 * 3600) return t('avail', { v })
    return since >= 3600 ? t('availHours', { v, n: Math.floor(since / 3600) }) : t('availMinutes', { v, n: Math.max(1, Math.round(since / 60)) })
  }

  return (
    <div className="space-y-3 text-body">
      <div className="flex flex-wrap items-center gap-2">
        <Activity size={14} className="text-text-muted" />
        <span className="text-text-muted">{t('icmp')}</span>
        {state ? (
          <span className={state.ok ? 'text-emerald-400' : 'text-red-400'}>
            {state.ok ? t('up') : t('down')}
            {state.durationSec !== null && state.ok ? ` · ${(state.durationSec * 1000).toFixed(1)} ms` : ''}
            {state.avail24h !== null ? ` · ${availText(state.avail24h, state.sinceSec)}` : ''}
            <span className="text-text-muted"> · {state.target}{state.job !== 'blackbox-icmp-cmd' ? ` (${state.job})` : ''}</span>
          </span>
        ) : <span className="text-text-muted">{mine ? t('waiting') : t('none')}</span>}
      </div>

      {mine && <p className="text-xs text-text-muted">{t('fromHub')}</p>}

      {canEdit && mine !== undefined && (
        <div className="flex flex-wrap items-center gap-2">
          <input value={target} onChange={(e) => setTarget(e.target.value.trim())} placeholder="10.0.0.1" aria-label={t('target')} className={INPUT} list={`ips-${device.id}`} />
          <datalist id={`ips-${device.id}`}>{ips.map((ip) => <option key={ip} value={ip} />)}</datalist>
          <button type="button" className={`${BTN} text-accent border-accent/40`} disabled={!target || target === mine?.target} onClick={() => setCheck(target)}>
            {mine ? t('changeCheck') : t('addCheck')}
          </button>
          {mine && <button type="button" className={BTN} onClick={() => setCheck(null)}><Trash2 size={12} /> {t('removeCheck')}</button>}
        </div>
      )}

      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-text-muted">{t('alerts')}</span>
          {canEdit && mine && PRESETS.map((p) => (
            <button key={p.key} type="button" className={BTN} onClick={() => addPreset(p)}
              disabled={deviceRules.some((r) => r.query === p.query.replace('{t}', mine.target))}>
              <BellPlus size={12} /> {t(`presetBtn.${p.key}`)}
            </button>
          ))}
          <Link href="/alerts" className="text-xs text-accent hover:underline ml-auto">{t('allAlerts')}</Link>
        </div>
        {deviceRules.length === 0
          ? <p className="text-xs text-text-muted">{canEdit && !mine ? t('noRulesHint') : t('noRules')}</p>
          : (
            <ul className="space-y-0.5">
              {deviceRules.map((r) => {
                const st = r.enabled ? status(r.id) : 'disabled'
                return (
                  <li key={r.id} className="flex items-center gap-2">
                    <CircleDot size={11} className={st === 'firing' ? 'text-red-400' : st === 'pending' ? 'text-amber-400' : st === 'disabled' ? 'text-text-muted' : 'text-emerald-400'} />
                    <span className="text-text-primary">{r.name}</span>
                    <span className={r.severity === 'critical' ? 'text-red-400 text-xs' : 'text-amber-400 text-xs'}>{r.severity}</span>
                    {canEdit && (
                      <button type="button" aria-label={t('removeRule')} title={t('removeRule')} className="ml-auto p-1 text-text-muted hover:text-red-400"
                        onClick={() => { if (confirm(t('confirmRemoveRule', { name: r.name }))) void saveRules(rules.filter((x) => x.id !== r.id)) }}>
                        <Trash2 size={12} />
                      </button>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
      </div>
      {msg && <p role="status" className="text-xs text-text-muted">{msg}</p>}
    </div>
  )
}
