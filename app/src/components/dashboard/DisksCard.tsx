'use client'

// Диски · SMART — 2 SSD системного RAID (PERC 6/i) + 9 дисков полки полка (ZFS pool).
// Данные — коллектор normal.smart (smartctl_exporter, метка disk_role). Подробно — Grafana «SMART».

import { HardDrive } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslations } from 'next-intl'
import InfoHint from '@/components/InfoHint'
import { useInventory } from '@/hooks/useInventory'
import { useAggEntry } from '@/lib/useAggEntry'
import DataStatus from '@/components/DataStatus'
import { roleKey } from '@/lib/disk-role'
import type { SmartSnapshot, SmartDisk } from '@/lib/collect/collectors/monitoring'

// Диск «требует внимания»: SMART FAIL, ресурс SSD < 20%, неисправимые/ожидающие > 0, переназначенные > 0.
function problems(d: SmartDisk): boolean {
  return !d.smartOk || (d.wearLeftPct !== null && d.wearLeftPct < 20) || (d.uncorrectable ?? 0) > 0
    || (d.pending ?? 0) > 0 || (d.reallocated ?? 0) > 0
}

const cellTone = (v: number | null, warn: number, bad: number) =>
  v === null ? 'text-text-muted/50' : v >= bad ? 'text-red-400 font-semibold' : v >= warn ? 'text-yellow-400' : 'text-text-muted'

const wearTone = (v: number | null) =>
  v === null ? 'text-text-muted/50' : v < 20 ? 'text-red-400 font-semibold' : v < 50 ? 'text-yellow-400' : 'text-accent'

type ColKey = 'role' | 'model' | 'protocol' | 'smart' | 'wear' | 'temp' | 'hours' | 'realloc' | 'uncorr' | 'crc'
const COLS: { key: ColKey }[] = [
  { key: 'role' }, { key: 'model' }, { key: 'protocol' }, { key: 'smart' }, { key: 'wear' }, { key: 'temp' }, { key: 'hours' }, { key: 'realloc' }, { key: 'uncorr' }, { key: 'crc' },
]
// «pool: raidz1 HDD» → «pool»; у метки без имени пула (системный RAID) группа не показывается
function roleGroup(role: string): string {
  const head = role.includes(':') ? role.split(':')[0].trim() : ''
  return /^[\x20-\x7e]+$/.test(head) ? head : ''
}

export default function DisksCard() {
  const tu = useTranslations('ui')
  const t = useTranslations('dashboard.disks')
  const tr = useTranslations('infrastructure.hw')
  const status = useAggEntry<SmartSnapshot>('normal.smart')
  const data = status.data && 'disks' in status.data ? status.data : null
  // подпись системных дисков — из site.json → rack[].raid (название контроллера и уровень RAID)
  const sysRaid = useInventory()?.rack?.find(r => r.raid)?.raid
  const [sort, setSort] = useState<{ key: ColKey; desc: boolean }>({ key: 'role', desc: false })
  const sorted = useMemo(() => {
    const val = (d: SmartDisk): string | number => {
      switch (sort.key) {
        case 'role': return d.role
        case 'model': return d.model
        case 'protocol': return d.protocol
        case 'smart': return d.smartOk ? 1 : 0
        case 'wear': return d.wearLeftPct ?? 101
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

  return (
    <div className="bg-surface border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <HardDrive size={16} className="ic-storage" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">{t('title')}</span>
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
                <tr className="text-text-muted text-[0.6875rem] uppercase tracking-wide border-b border-border/60">
                  {COLS.map((c, i) => (
                    <th key={c.key} onClick={() => setSort(p => ({ key: c.key, desc: p.key === c.key ? !p.desc : c.key !== 'role' && c.key !== 'model' && c.key !== 'protocol' }))}
                      className={`font-medium py-1.5 cursor-pointer select-none hover:text-text-primary whitespace-nowrap ${i === 0 ? 'text-left pl-3 pr-2' : i < 3 ? 'text-left pr-2' : 'text-center px-2'}`}>
                      {c.key === 'protocol' ? tu('dash.protocol') : t(c.key)}{sort.key === c.key ? (sort.desc ? ' ↓' : ' ↑') : ''}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                {sorted.map(d => (
                  <tr key={d.device} className={`border-b border-border/30 ${problems(d) ? 'bg-yellow-400/[0.04]' : ''}`}>
                    <td className="py-1.5 pl-3 pr-2 font-sans whitespace-nowrap">
                      {roleKey(d.role) === 'system' && sysRaid
                        ? <span className="text-text-primary">{sysRaid}</span>
                        : <><span className="text-text-primary">{roleGroup(d.role)}</span><span className="text-text-muted"> {tr(`role.${roleKey(d.role)}`)}</span></>}
                    </td>
                    <td className="py-1.5 pr-2 text-text-primary whitespace-nowrap" title={`${d.serial} · ${d.device}`}>{d.model}</td>
                    <td className="py-1.5 pr-2 text-text-muted whitespace-nowrap">{d.protocol || '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${d.smartOk ? 'text-accent' : 'text-red-400 font-semibold'}`}>
                      {d.smartOk ? 'OK' : 'FAIL'}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${wearTone(d.wearLeftPct)}`}>
                      {d.wearLeftPct === null ? <span title={t('noLife')}>—</span> : `${d.wearLeftPct}%`}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.tempC, 45, 55)}`}>
                      {d.tempC === null ? '—' : `${d.tempC}°`}
                    </td>
                    <td className="py-1.5 px-2 text-center text-text-muted">
                      {d.powerOnHours === null ? '—' : t('years', { v: (d.powerOnHours / 8766).toFixed(1) })}
                    </td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.reallocated, 1, 100)}`}>{d.reallocated ?? '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.uncorrectable, 1, 50)}`}>{d.uncorrectable ?? '—'}</td>
                    <td className={`py-1.5 px-2 text-center ${cellTone(d.crc, 1, 1e9)}`}>{d.crc ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}
