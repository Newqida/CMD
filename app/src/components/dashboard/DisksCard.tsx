'use client'

// Disks · SMART — the system RAID disks + the shelf disks (ZFS pool).
// Data — the normal.smart collector (smartctl_exporter; roles from the storage layout). Details — Grafana "SMART".

import Link from 'next/link'
import { HardDrive } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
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

type ColKey = 'role' | 'place' | 'model' | 'protocol' | 'smart' | 'wear' | 'temp' | 'hours' | 'realloc' | 'uncorr' | 'crc'
const COLS: { key: ColKey }[] = [
  { key: 'role' }, { key: 'place' }, { key: 'model' }, { key: 'protocol' }, { key: 'smart' }, { key: 'wear' }, { key: 'temp' }, { key: 'hours' }, { key: 'realloc' }, { key: 'uncorr' }, { key: 'crc' },
]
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
        case 'protocol': return d.protocol
        case 'smart': return d.hidden || d.unknown ? -1 : !d.smartOk ? 0 : d.warn ? 0.5 : 1
        case 'wear': return d.wearLeftPct ?? d.hddLifePct ?? 101
        case 'temp': return d.tempC ?? -1
        case 'hours': return d.powerOnHours ?? -1
        case 'realloc': return d.reallocated ?? -1
        case 'uncorr': return d.uncorrectable ?? -1
        default: return d.crc ?? -1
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
        <InfoHint text={t('legend')} />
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
                    <th key={c.key} onClick={() => setSort(p => ({ key: c.key, desc: p.key === c.key ? !p.desc : c.key !== 'role' && c.key !== 'place' && c.key !== 'model' && c.key !== 'protocol' }))}
                      className={`font-medium py-1.5 px-2 text-center cursor-pointer select-none hover:text-text-primary whitespace-nowrap ${i === 0 ? 'pl-3' : ''}`}>
                      {c.key === 'protocol' ? tu('dash.protocol') : t(c.key)}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                {sorted.map(d => (
                  <tr key={`${d.host}|${d.device}`} className={`border-b border-border/30 ${problems(d) ? 'bg-yellow-400/4' : ''}`}>
                    <td className="py-1.5 pl-3 pr-2 text-center font-sans whitespace-nowrap">
                      {d.raid || (roleKey(d.role) === 'system' && sysRaid)
                        ? <span className="text-text-primary">{(roleKey(d.role) === 'system' && sysRaid) || d.raid}</span>
                        // a plain disk the system is on; "RAID" is for one read through a controller
                        : roleKey(d.role) === 'system' && other && !/megaraid|cciss|areca|aacraid|3ware/.test(d.device)
                        ? <span className="text-text-primary">{t('system')}</span>
                        : <><span className="text-text-primary">{roleGroup(d.role)}</span><span className="text-text-muted text-xs"> {tr(`role.${roleKey(d.role)}`)}</span></>}
                    </td>
                    {cols.some((c) => c.key === 'place') && <td className="py-1.5 px-2 text-center text-text-primary whitespace-nowrap">{d.place ?? '—'}</td>}
                    <td className="py-1.5 px-2 text-center text-text-primary whitespace-nowrap" title={d.hidden ? undefined : [d.host, d.device, d.serial].filter(Boolean).join(' · ')}>
                      {d.hidden ? <span className="font-sans text-text-muted">{t('hidden')}</span> : d.model}
                    </td>
                    <td className="py-1.5 px-2 text-center text-text-muted whitespace-nowrap text-xs">{d.protocol || '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${d.hidden || d.unknown ? 'text-text-muted' : !d.smartOk ? 'text-red-400 font-semibold' : d.warn ? 'text-warn font-semibold' : 'text-accent'}`} title={d.warn ? t('warnHint') : undefined}>
                      {d.hidden || d.unknown ? '—' : !d.smartOk ? 'FAIL' : d.warn ? 'WARN' : 'OK'}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${wearTone(d.wearLeftPct ?? d.hddLifePct)}`}>
                      {d.wearLeftPct !== null ? `${d.wearLeftPct}%`
                        : d.hddLifePct !== null ? <span title={t('hddLife', { n: (d.loadCycles ?? 0).toLocaleString(locale), rated: (d.loadCyclesRated ?? 0).toLocaleString(locale) })} className="underline decoration-dotted decoration-text-muted/40 underline-offset-2">{d.hddLifePct}%</span>
                        : <span title={d.hidden ? undefined : t('noLife')}>—</span>}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.tempC, 45, 55)}`}>
                      {d.tempC === null ? '—' : `${d.tempC}°`}
                    </td>
                    <td className="py-1.5 px-2 text-center text-text-muted text-xs">
                      {d.powerOnHours === null ? '—' : t('hoursV', { v: d.powerOnHours.toLocaleString(locale) })}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.reallocated, 1, 100)}`}>{d.reallocated ?? '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.uncorrectable, 1, 50)}`}>{d.uncorrectable ?? '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.crc, 1, 1e9)}`}>{d.crc ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* what is missing in those rows, why, and what fills it */}
          {behind.length > 0 && (
            <p className="mt-3 text-xs text-text-muted">
              {t('hiddenWhy', { count: behind.length, raid: behind[0].raid ?? 'RAID' })}{' '}
              <Link href="/settings?tab=agents" className="text-accent hover:underline whitespace-nowrap">{tn('addAgent')}</Link>
            </p>
          )}
        </>
      )}
    </div>
  )
}
