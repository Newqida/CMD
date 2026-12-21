'use client'

// The iron of one server, in blocks that appear only when there is something in them. For a server whose metrics
// never arrived: with metrics the cards of /platform say all of this and more (AgentPlatformView).
//
// Two different sources meet here. The chassis, the drives and the network cards come from the agent's own
// snapshot, so they are there even on a server whose metrics have never arrived. Temperatures, fans, power and
// the guest list come from exporters the server scrapes itself (ipmi_exporter, pve_exporter) and reach the hub
// as ordinary metrics — nobody scraping them simply means these blocks are not drawn.

import { useTranslations } from 'next-intl'
import { Cpu, HardDrive, Network, Thermometer, Fan, Zap, Boxes } from 'lucide-react'
import type { ServerDetail } from '@/lib/agentServers'

function Card({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 text-xs text-text-muted mb-3">{icon}{title}</div>
      {children}
    </div>
  )
}

const size = (b: number): string => {
  if (!Number.isFinite(b) || b <= 0) return '—'
  const u = ['B', 'kB', 'MB', 'GB', 'TB']
  let i = 0, v = b
  while (v >= 1000 && i < u.length - 1) { v /= 1000; i++ }
  return `${v.toFixed(v >= 100 || i === 0 ? 0 : 1)} ${u[i]}`
}

const HEALTH_TONE: Record<string, string> = { ok: 'text-accent', warn: 'text-warn', fail: 'text-bad' }

export default function ServerIron({ s }: { s: ServerDetail }) {
  const t = useTranslations('servers.iron')
  const hasSensors = s.temps.length > 0 || s.fans.length > 0 || s.powerW !== null

  return (
    <>
      {hasSensors && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <Card icon={<Thermometer size={14} />} title={t('temps')}>
            {s.temps.length === 0 ? <div className="text-xs text-text-muted">—</div> : (
              <div className="space-y-1.5 text-xs">
                {s.temps.map((x) => (
                  <div key={x.name} className="flex justify-between gap-3">
                    <span className="text-text-muted truncate">{x.name}</span>
                    <span className="text-text-primary shrink-0 tabular-nums">{x.value.toFixed(0)} °C</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card icon={<Fan size={14} />} title={t('fans')}>
            {s.fans.length === 0 ? <div className="text-xs text-text-muted">—</div> : (
              <div className="space-y-1.5 text-xs">
                {s.fans.map((x) => (
                  <div key={x.name} className="flex justify-between gap-3">
                    <span className="text-text-muted truncate">{x.name}</span>
                    <span className="text-text-primary shrink-0 tabular-nums">{x.value.toFixed(0)} RPM</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
          <Card icon={<Zap size={14} />} title={t('power')}>
            <div className="text-2xl text-text-primary tabular-nums">
              {s.powerW === null ? '—' : `${s.powerW.toFixed(0)} W`}
            </div>
          </Card>
        </div>
      )}

      {s.guests.length > 0 && (
        <Card icon={<Boxes size={14} />} title={t('guests', { n: s.guests.length })}>
          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {s.guests.map((g) => (
              <div key={g.id} className="flex items-center gap-2 min-w-0">
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${g.running ? 'bg-accent' : 'bg-text-muted'}`} />
                <span className="text-text-primary truncate">{g.name || g.id}</span>
                <span className="text-text-muted font-mono shrink-0 ml-auto">{g.id}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Drives s={s} />

      {s.nics.length > 0 && (
        <Card icon={<Network size={14} />} title={t('nics')}>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            {s.nics.map((n) => (
              <div key={n.name} className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${n.state === 'up' ? 'bg-accent' : 'bg-text-muted'}`} />
                  <span className="font-mono text-text-primary truncate">{n.name}</span>
                </div>
                <div className="text-text-muted font-mono pl-3">{n.mac || '—'}</div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </>
  )
}

/** The disks as the agent's own snapshot lists them: what a server shows until somebody reads their SMART. */
export function Drives({ s }: { s: ServerDetail }) {
  const t = useTranslations('servers.iron')
  if (s.disks.length === 0) return null
  return (
    <Card icon={<HardDrive size={14} />} title={t('drives')}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-text-muted">
              <th className="text-left py-1 pr-4">{t('drive')}</th>
              <th className="text-left py-1 pr-4">{t('model')}</th>
              <th className="text-left py-1 pr-4">{t('size')}</th>
              <th className="text-left py-1 pr-4">{t('serial')}</th>
              <th className="text-left py-1">{t('health')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {s.disks.map((d) => (
              <tr key={d.name}>
                <td className="py-1.5 pr-4 font-mono text-text-primary">{d.name}</td>
                <td className="py-1.5 pr-4 text-text-muted">{d.model || '—'}</td>
                <td className="py-1.5 pr-4 text-text-muted tabular-nums">{size(d.sizeBytes)}</td>
                <td className="py-1.5 pr-4 text-text-muted font-mono">{d.serial || '—'}</td>
                <td className={`py-1.5 ${d.health ? HEALTH_TONE[d.health] ?? 'text-text-muted' : 'text-text-muted'}`}>
                  {d.health ? t(`healthState.${d.health}`) : t('healthUnknown')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

export function Chassis({ chassis }: { chassis: ServerDetail['chassis'] }) {
  const t = useTranslations('servers.iron')
  if (!chassis) return null
  const name = [chassis.vendor, chassis.model].filter(Boolean).join(' ')
  return (
    <span className="flex items-center gap-1.5 text-xs text-text-muted">
      <Cpu size={12} />
      <span>{name || '—'}</span>
      {chassis.serial && <span className="font-mono">· {t('serial')} {chassis.serial}</span>}
    </span>
  )
}
