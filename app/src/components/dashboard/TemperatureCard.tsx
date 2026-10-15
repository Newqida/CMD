'use client'

import InfoHint from '@/components/InfoHint'
import { useTranslations } from 'next-intl'
import { useAggEntry } from '@/lib/useAggEntry'
import { Thermometer, AlertTriangle } from 'lucide-react'

interface IpmiTemp { name: string; value: number; unit: string; status: string }
interface HostTemp { chip: string; sensor: string; label: string; value: number }

interface IpmiResp { temps: IpmiTemp[]; fans: unknown[]; error: string | null }
interface HostResp { temps: HostTemp[]; error: string | null }

// Thresholds shared by all sensors. CPU cores are usually hotter than the inlet,
// but 65°C is a universally safe limit for both.
function tempColor(c: number): string {
  if (c >= 65) return 'text-red-400'
  if (c >= 45) return 'text-yellow-400'
  return 'text-accent'
}
function tempBarColor(c: number): string {
  if (c >= 65) return 'bg-red-400'
  if (c >= 45) return 'bg-yellow-400'
  return 'bg-accent'
}

// Group host temps by chip so the UI shows coretemp/nct/nvme separately.
// Inside a group sort with sensorOrder — Package first, Core 0..N, then unnamed ones.
function groupByChip(temps: HostTemp[]): Map<string, HostTemp[]> {
  const m = new Map<string, HostTemp[]>()
  for (const t of temps) {
    const arr = m.get(t.chip) ?? []
    arr.push(t)
    m.set(t.chip, arr)
  }
  for (const [k, arr] of Array.from(m.entries())) {
    m.set(k, arr.sort((a: HostTemp, b: HostTemp) => sensorOrder(a.label) - sensorOrder(b.label)))
  }
  return m
}

// A readable chip name for the group. node_exporter gives the chip as
// "platform_coretemp_0", "nct6779_isa_0290", "nvme_pci_0100" etc.
function chipLabel(chip: string): string {
  if (chip.includes('coretemp')) {
    // platform_coretemp_0 → "CPU 0", platform_coretemp_1 → "CPU 1" (dual socket)
    const socket = chip.match(/coretemp_(\d+)/)?.[1]
    return socket !== undefined ? `CPU ${socket}` : 'CPU'
  }
  if (chip.includes('nct') || chip.includes('smsc') || chip.includes('lm')) return `Motherboard · ${chip}`
  if (chip.includes('nvme'))      return `NVMe · ${chip}`
  if (chip.includes('acpi'))      return `ACPI · ${chip}`
  return chip
}

// Sorting inside a chip: Package first, then Core 0..N.
// "Package id 0" comes first so it is visible — it is the hottest spot of the CPU.
function sensorOrder(label: string): number {
  if (/package/i.test(label)) return 0
  const coreN = label.match(/core\s*(\d+)/i)
  if (coreN) return 10 + parseInt(coreN[1], 10)
  const tempN = label.match(/temp(\d+)/)
  if (tempN) return 1000 + parseInt(tempN[1], 10)
  return 500
}

export default function TemperatureCard() {
  const tu = useTranslations('ui')
  const t = useTranslations('dashboard.temperature')
  // Both temperature sources come from aggStore (SSE):
  //  - ipmi.thermal — BMC ambient + fans (30s cadence)
  //  - slow.hostTemps — hwmon sensors of the Proxmox host (CPU/board/NVMe)
  const ipmiStatus = useAggEntry<{
    temperatures: { name: string; celsius: number; status: string }[]
    fans: unknown[]
  }>('ipmi.thermal')
  const hostStatus = useAggEntry<HostResp>('slow.hostTemps')

  const ipmi: IpmiResp | null = ipmiStatus.data ? {
    temps: (ipmiStatus.data.temperatures ?? []).map(t => ({ name: t.name, value: t.celsius, unit: 'C', status: t.status })),
    fans: ipmiStatus.data.fans ?? [],
    error: null,
  } : null
  const host: HostResp | null = hostStatus.data ?? null

  const loading = ipmiStatus.loading && hostStatus.loading

  if (loading) {
    return (
      <div className="bg-surface border border-border rounded-xl p-4 h-32 flex items-center justify-center">
        <span className="text-text-muted text-xs">{t('loading')}</span>
      </div>
    )
  }

  const ipmiTemps = ipmi?.temps ?? []
  const hostTemps = host?.temps ?? []
  const nothing = ipmiTemps.length === 0 && hostTemps.length === 0

  const maxTemp = Math.max(
    0,
    ...ipmiTemps.map(t => t.value),
    ...hostTemps.map(t => t.value),
  )

  const groups = groupByChip(hostTemps)

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col">
      <div className="flex items-center gap-2 mb-3">
        <Thermometer size={16} className="ic-thermal" />
        <span className="text-text-muted text-sm font-medium uppercase tracking-wide">
          {t('title')}
        </span>
        <InfoHint text={tu('hint.temp')} />
        {maxTemp >= 65 && (
          <AlertTriangle size={11} className="text-yellow-400 ml-1" />
        )}
      </div>

      {nothing && (
        <div className="text-xs text-text-muted py-6 text-center">
          {t('noData')}
        </div>
      )}

      {/* Ambient — a large line on top (the main value for the server room) */}
      {ipmiTemps.length > 0 && (
        <div className="space-y-2 mb-3">
          {/* negative BMC readings are a margin to the threshold, not a temperature: not shown */}
          {ipmiTemps.filter(x => x.value >= 0).map(t => (
            <div key={`ipmi-${t.name}`}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-text-muted text-sm flex items-center gap-1.5">
                  <Thermometer size={13} /> {t.name}
                </span>
                <span className={`text-2xl font-mono font-semibold ${tempColor(t.value)}`}>
                  {t.value}°C
                </span>
              </div>
              <div className="w-full bg-background rounded-full h-1.5">
                <div
                  className={`${tempBarColor(t.value)} h-1.5 rounded-full transition-all duration-500`}
                  style={{ width: `${Math.min((t.value / 90) * 100, 100)}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CPU sensors — like in btop: one column per CPU, label, bar and value in a row; the block is centred in the card */}
      {groups.size > 0 && (
        <div className="flex-1 flex items-center justify-center">
          <div className="grid w-full max-w-xl grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
            {Array.from(groups.entries()).map(([chip, sensors]) => (
              <div key={chip}>
                <div className="text-text-muted text-xs mb-1 font-mono uppercase tracking-wide">{chipLabel(chip)}</div>
                {sensors.map(s => (
                  <div key={`${chip}-${s.sensor}`} className="flex items-center gap-2 py-[3px] font-mono text-sm">
                    <span className="w-16 shrink-0 text-text-muted truncate">{(s.label || s.sensor).replace(/^Core /, 'C')}</span>
                    <span className="h-1.5 flex-1 rounded-full bg-background overflow-hidden">
                      <span className={`block h-1.5 rounded-full ${tempBarColor(s.value)} transition-all duration-500`} style={{ width: `${Math.min((s.value / 90) * 100, 100)}%` }} />
                    </span>
                    <span className={`w-12 text-right ${tempColor(s.value)}`}>{s.value.toFixed(0)}°C</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
