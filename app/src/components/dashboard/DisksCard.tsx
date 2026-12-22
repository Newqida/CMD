'use client'

// Disks · SMART — the system RAID disks + the shelf disks (ZFS pool).
// Data — the normal.smart collector (smartctl_exporter; roles from the storage layout). Details — Grafana "SMART".

import Link from 'next/link'
import { HardDrive } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { useInventory } from '@/hooks/useInventory'
import { useAggEntry } from '@/lib/useAggEntry'
import { useAggOverride } from '@/lib/aggOverride'
import DataStatus from '@/components/DataStatus'
import { roleKey } from '@/lib/disk-role'
import type { SmartSnapshot, SmartDisk } from '@/lib/collect/collectors/monitoring'

// A disk "needs attention": SMART FAIL, SSD life < 20%, uncorrectable/pending > 0, reallocated > 0.
function problems(d: SmartDisk): boolean {
  return !d.smartOk || !!d.warn || (d.wearLeftPct !== null && d.wearLeftPct < 20) || (d.uncorrectable ?? 0) > 0
    || (d.pending ?? 0) > 0 || (d.reallocated ?? 0) > 0
}

const cellTone = (v: number | null, warn: number, bad: number) =>
  v === null ? 'text-text-muted' : v >= bad ? 'text-red-400 font-semibold' : v >= warn ? 'text-yellow-400' : 'text-text-muted'

const wearTone = (v: number | null) =>
  v === null ? 'text-text-muted' : v < 20 ? 'text-red-400 font-semibold' : v < 50 ? 'text-yellow-400' : 'text-accent'

type ColKey = 'role' | 'place' | 'model' | 'smart' | 'wear' | 'temp' | 'hours' | 'errors'
const COLS: { key: ColKey }[] = [
  { key: 'role' }, { key: 'place' }, { key: 'model' }, { key: 'smart' }, { key: 'wear' }, { key: 'temp' }, { key: 'hours' }, { key: 'errors' },
]
/** remapped, unreadable, damaged on the way: one column, the three told apart under the pointer; null — the disk counts none */
const errorsOf = (d: SmartDisk): number | null => {
  const n = [d.reallocated, d.uncorrectable, d.crc].filter((x): x is number => x !== null && x !== undefined)
  return n.length ? n.reduce((a, b) => a + b, 0) : null
}
// "pool: raidz1 HDD" → "pool"; a label without a pool name (system RAID) shows no group
function roleGroup(role: string): string {
  const head = role.includes(':') ? role.split(':')[0].trim() : ''
  return /^[\x20-\x7e]+$/.test(head) ? head : ''
}

export default function DisksCard() {
  // the site's language, not the browser's: the server renders this table too
  const locale = useLocale()
  const tu = useTranslations('ui')
  const t = useTranslations('dashboard.disks')
  const tr = useTranslations('infrastructure.hw')
  const tn = useTranslations('dashboard.node')
  const status = useAggEntry<SmartSnapshot>('normal.smart')
  const data = status.data && 'disks' in status.data ? status.data : null
  // caption of the system disks — from site.json → rack[].raid (controller name and RAID level)
  const other = useAggOverride() !== null
  const siteRaid = useInventory()?.rack?.find(r => r.raid)?.raid
  const sysRaid = other ? undefined : siteRaid
  const [sort, setSort] = useState<{ key: ColKey; desc: boolean }>({ key: 'role', desc: false })
  const sorted = useMemo(() => {
    const val = (d: SmartDisk): string | number => {
      switch (sort.key) {
        // the disks the system is on come first, the pools after them
        case 'role': return roleKey(d.role) === 'system' ? '' : d.role || '~'
        case 'place': return (d.place ?? '').replace(/\d+/g, (n) => n.padStart(4, '0'))
        case 'model': return d.model
        case 'smart': return d.hidden || d.unknown ? -1 : !d.smartOk ? 0 : d.warn ? 0.5 : 1
        case 'wear': return d.wearLeftPct ?? d.hddLifePct ?? 101
        case 'temp': return d.tempC ?? -1
        case 'hours': return d.powerOnHours ?? -1
        default: return errorsOf(d) ?? -1
      }
    }
    const list = [...(data?.disks ?? [])].sort((a, b) => {
      const x = val(a), y = val(b)
      return typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
    })
    return sort.desc ? list.reverse() : list
  }, [data, sort])

  // only a machine whose boxes tell their bays has this column
  const behind = data?.disks.filter((d) => d.hidden) ?? []
  const cols = COLS.filter((c) => c.key !== 'place' || data?.disks.some((d) => d.place))

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full">
      <div className="flex items-center gap-2 mb-3">
        <HardDrive size={16} className="ic-storage" />
        <span className="text-text-primary  text-sm font-medium">{t('title')}</span>
        <span className="ml-auto flex items-center gap-3">
          <DataStatus status={status} compact />
        </span>
      </div>

      {!data ? (
        <div className="text-xs text-text-muted py-6 text-center">{t('loading')}</div>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-text-muted text-xs border-b border-border/60">
                  {cols.map((c, i) => (
                    <th key={c.key} onClick={() => setSort(p => ({ key: c.key, desc: p.key === c.key ? !p.desc : c.key !== 'role' && c.key !== 'place' && c.key !== 'model' }))}
                      className={`font-medium py-1.5 px-1.5 text-center cursor-pointer select-none hover:text-text-primary whitespace-nowrap ${i === 0 ? 'pl-2' : ''}`}>
                      {t(c.key)}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                {sorted.map(d => (
                  <tr key={`${d.host}|${d.device}`} className={`border-b border-border/30 ${problems(d) ? 'bg-yellow-400/4' : ''}`}>
                    <td className="py-1.5 pl-2 pr-1.5 text-center whitespace-nowrap">
                      {d.raid || (roleKey(d.role) === 'system' && sysRaid)
                        ? <span className="text-text-primary">{(roleKey(d.role) === 'system' && sysRaid) || d.raid}</span>
                        // a plain disk the system is on; "RAID" is for one read through a controller
                        : roleKey(d.role) === 'system' && other && !/megaraid|cciss|areca|aacraid|3ware/.test(d.device)
                        ? <span className="text-text-primary">{t('system')}</span>
                        : <><span className="text-text-primary">{roleGroup(d.role)}</span><span className="text-text-muted text-xs"> {tr(`role.${roleKey(d.role)}`)}</span></>}
                    </td>
                    {cols.some((c) => c.key === 'place') && <td className="py-1.5 px-1.5 text-center text-text-primary whitespace-nowrap">{d.place ?? '—'}</td>}
                    <td className="py-1.5 px-1.5 text-center text-text-primary whitespace-nowrap" title={d.hidden ? undefined : [d.host, d.device, d.serial].filter(Boolean).join(' · ')}>
                      {d.hidden ? <span className="text-text-muted">{t('hidden')}</span> : <>{d.model}{d.protocol && <span className="text-text-muted"> · {d.protocol}</span>}</>}
                    </td>
                    <td className={`py-1.5 px-1.5 text-center ${d.hidden || d.unknown ? 'text-text-muted' : !d.smartOk ? 'text-red-400 font-semibold' : d.warn ? 'text-warn font-semibold' : 'text-accent'}`} title={d.warn ? t('warnHint') : undefined}>
                      {d.hidden || d.unknown ? '—' : !d.smartOk ? 'FAIL' : d.warn ? 'WARN' : 'OK'}
                    </td>
                    <td className={`py-1.5 px-1.5 text-center ${wearTone(d.wearLeftPct ?? d.hddLifePct)}`}>
                      {d.wearLeftPct !== null ? `${d.wearLeftPct}%`
                        : d.hddLifePct !== null ? <span title={t('hddLife', { n: (d.loadCycles ?? 0).toLocaleString(locale), rated: (d.loadCyclesRated ?? 0).toLocaleString(locale) })} className="underline decoration-dotted decoration-text-muted/40 underline-offset-2">{d.hddLifePct}%</span>
                        : <span title={d.hidden ? undefined : t('noLife')}>—</span>}
                    </td>
                    <td className={`py-1.5 px-1.5 text-center ${cellTone(d.tempC, 45, 55)}`}>
                      {d.tempC === null ? '—' : `${d.tempC}°`}
                    </td>
                    <td className="py-1.5 px-1.5 text-center text-text-muted text-xs">
                      {d.powerOnHours === null ? '—' : t('hoursV', { v: d.powerOnHours.toLocaleString(locale) })}
                    </td>
                    <td className={`py-1.5 px-1.5 text-center ${(d.reallocated ?? 0) >= 100 || (d.uncorrectable ?? 0) >= 50 ? 'text-red-400 font-semibold' : cellTone(errorsOf(d), 1, 1e9)}`}
                      title={errorsOf(d) === null ? undefined : t('errorsHint', { realloc: d.reallocated ?? '—', uncorr: d.uncorrectable ?? '—', crc: d.crc ?? '—' })}>{errorsOf(d) ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* what is missing in those rows, why, and what fills it */}
          {behind.length > 0 && (
            // as wide as the table and no wider: a long line would push the chart away
            <p className="mt-3 w-0 min-w-full text-xs text-text-muted">
              {t('hiddenWhy', { count: behind.length, raid: behind[0].raid ?? 'RAID' })}{' '}
              {data.controller ? t('hiddenBmc', { host: data.controller.host, via: data.controller.via === 'ipmi' ? 'IPMI' : 'Redfish' }) : t('hiddenNoBmc')}{' '}
              <Link href="/settings?tab=agents" className="text-accent hover:underline whitespace-nowrap">{tn('addAgent')}</Link>
            </p>
          )}
        </>
      )}
    </div>
  )
}
