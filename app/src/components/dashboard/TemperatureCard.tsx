'use client'

import InfoHint from '@/components/InfoHint'
import { useTranslations } from 'next-intl'
import { useServerEntry } from './ServerContext'
import { Thermometer, AlertTriangle } from 'lucide-react'

interface IpmiTemp { name: string; value: number; unit: string; status: string }
interface HostTemp { chip: string; chipName?: string; sensor: string; label: string; value: number }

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

// CPU chips: Intel coretemp, AMD k10temp / zenpower. The driver name comes from node_hwmon_chip_names;
// older data without it — by the chip id ("platform_coretemp_0").
const isCpuChip = (chip: string, name = '') => /coretemp|k10temp|zenpower/.test(name || chip)

// A readable chip name for the group: CPU chips are numbered in socket order (CPU 0, CPU 1 — one or two,
// whatever the server has; a new socket shows up on the next poll), the rest — by their driver.
function chipLabels(groups: Map<string, HostTemp[]>): Map<string, string> {
  const out = new Map<string, string>()
  const cpus = Array.from(groups.entries()).filter(([chip, ss]) => isCpuChip(chip, ss[0]?.chipName)).map(([chip]) => chip)
    .sort((a, b) => Number(a.match(/(\d+)$/)?.[1] ?? 0) - Number(b.match(/(\d+)$/)?.[1] ?? 0) || a.localeCompare(b))
  cpus.forEach((chip, i) => out.set(chip, cpus.length > 1 ? `CPU ${i}` : 'CPU'))
  for (const [chip, ss] of Array.from(groups.entries())) {
    if (out.has(chip)) continue
    const name = ss[0]?.chipName || chip
    out.set(chip, /nct|smsc|it87|lm\d/.test(name) ? `Motherboard · ${name}` : /nvme/.test(name) ? `NVMe · ${name}` : /acpi/.test(name) ? `ACPI · ${name}` : name)
  }
  return out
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
  const { status: ipmiStatus, data: ipmiData } = useServerEntry<{
    temperatures: { name: string; celsius: number; status: string }[]
    fans: unknown[]
  }>('ipmi.thermal')
  const { status: hostStatus, data: hostData } = useServerEntry<HostResp>('slow.hostTemps')

  const ipmi: IpmiResp | null = ipmiData ? {
    temps: (ipmiData.temperatures ?? []).map(t => ({ name: t.name, value: t.celsius, unit: 'C', status: t.status })),
    fans: ipmiData.fans ?? [],
    error: null,
  } : null
  const host: HostResp | null = hostData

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
  const labels = chipLabels(groups)
  // CPU chips first (side by side), the rest after them
  const ordered = Array.from(groups.entries()).sort(([a, x], [b, y]) =>
    Number(!isCpuChip(a, x[0]?.chipName)) - Number(!isCpuChip(b, y[0]?.chipName)) || (labels.get(a) ?? a).localeCompare(labels.get(b) ?? b))
  const cols = Math.min(2, groups.size)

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

      {/* the content is centred vertically in the card (the row may be taller than it) */}
      <div className="flex-1 flex flex-col justify-center gap-4">
      {nothing && (
        <div className="text-xs text-text-muted py-6 text-center">
          {t('noData')}
        </div>
      )}

      {/* Ambient — a large line on top (the main value for the server room) */}
      {ipmiTemps.length > 0 && (
        <div className="space-y-2">
          {/* negative BMC readings are a margin to the threshold, not a temperature: not shown */}
          {ipmiTemps.filter(x => x.value >= 0).map(t => (
            <div key={`ipmi-${t.name}`}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-text-muted text-xs flex items-center gap-1.5">
                  <Thermometer size={13} /> {t.name}
                </span>
                <span className={`text-2xl font-mono font-semibold ${tempColor(t.value)}`}>
                  {t.value}°C
                </span>
              </div>
              <div className="w-full bg-background rounded-full h-1.5">
                <div
                  className={`${tempBarColor(t.value)} h-1.5 rounded-full w-full origin-left transition-transform duration-300 `}
                  style={{ transform: `scaleX(${Math.min(1, (Math.min((t.value / 90) * 100, 100)) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }}
                />
              </div>
            </div>
          ))}
        </div>
      )}

      {/* CPU sensors — like in btop: one column per chip (one or two CPUs — as many as the server has),
          a row is label, bar and value; the chip name is centred above its column (between the ambient bar and the cores) */}
      {groups.size > 0 && (
        <div className="flex items-center justify-center">
          <div className="grid w-full max-w-xl gap-x-12 gap-y-4" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
            {ordered.map(([chip, sensors]) => (
              <div key={chip}>
                <div className="text-text-muted text-xs mb-1.5 font-mono text-center">{labels.get(chip)}</div>
                {sensors.map(s => (
                  <div key={`${chip}-${s.sensor}`} className="flex items-center gap-2 py-[3px] font-mono text-body">
                    <span className="w-16 shrink-0 text-text-muted truncate text-xs">{(s.label || s.sensor).replace(/^Core /, 'C')}</span>
                    <span className="h-1.5 flex-1 rounded-full bg-background overflow-hidden">
                      <span className={`block h-1.5 rounded-full ${tempBarColor(s.value)} w-full origin-left transition-transform duration-300 `} style={{ transform: `scaleX(${Math.min(1, (Math.min((s.value / 90) * 100, 100)) / 100)})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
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
    </div>
  )
}
