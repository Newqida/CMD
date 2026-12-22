'use client'

import type { ReactNode } from 'react'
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

// What this card is about: the air, the processors, the board, a graphics card. A chip of a network card measures nothing
// a person acts on here (its place is on the Network page one day), an NVMe disk has its row among the disks, and the
// sensor of ACPI speaks only where nothing better does.
const isBoardChip = (name: string) => /nct|smsc|it87|w83|f71|lm\d|dell_smm|asus|gigabyte|thinkpad|amdgpu|nouveau|radeon/.test(name)
function worthShowing(temps: HostTemp[]): HostTemp[] {
  const kept = temps.filter((x) => isCpuChip(x.chip, x.chipName) || isBoardChip(x.chipName || x.chip))
  return kept.length ? kept : temps.filter((x) => /acpi/.test(x.chipName || x.chip))
}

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

/** Dell's iDRAC calls the sensor of a processor just "Temp", one for each socket. */
function airNames<T extends { name: string }>(temps: T[]): T[] {
  const cpus = temps.filter((x) => /^temp$/i.test(x.name))
  return temps.map((x) => (cpus.includes(x) ? { ...x, name: cpus.length > 1 ? `CPU ${cpus.indexOf(x)} Temp` : 'CPU Temp' } : x))
}

/** "Core 12" → "C12", "Package id 0" → "Package": the chip is named above. */
const sensorName = (s: HostTemp) => (s.label || s.sensor).replace(/^Core /, 'C').replace(/^Package id \d+$/, 'Package')
/** every bar of a chip starts at the same place, right after its longest label */
const labelWidth = (list: HostTemp[]) => `${Math.min(12, Math.max(3, ...list.map((s) => sensorName(s).length)))}ch`

function Fill({ value }: { value: number }) {
  return <span className={`block h-1.5 rounded-full ${tempBarColor(value)} w-full origin-left transition-transform duration-300`}
    style={{ transform: `scaleX(${Math.max(0, Math.min(1, value / 90))})`, transitionTimingFunction: 'cubic-bezier(0.23, 1, 0.32, 1)' }} />
}

const ChipName = ({ children }: { children: ReactNode }) => <div className="text-text-muted text-xs mb-1.5 font-mono text-center">{children}</div>

function SensorRow({ s, width }: { s: HostTemp; width: string }) {
  return (
    <div className="flex items-center gap-2 py-[3px] font-mono text-body">
      <span className="shrink-0 text-text-muted truncate text-xs" style={{ width }} title={s.label || s.sensor}>{sensorName(s)}</span>
      <span className="h-1.5 flex-1 rounded-full bg-background overflow-hidden"><Fill value={s.value} /></span>
      <span className={`w-10 shrink-0 text-right ${tempColor(s.value)}`}>{s.value.toFixed(0)}°C</span>
    </div>
  )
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
  const hostTemps = worthShowing(host?.temps ?? [])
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
  // a processor with more cores than fit a column of the card, against the same number beside it
  const isWide = ([chip, ss]: [string, HostTemp[]]) => isCpuChip(chip, ss[0]?.chipName) && ss.length > 9
  const wide = ordered.filter(isWide), columns = ordered.filter((x) => !isWide(x))
  // negative BMC readings are a margin to the threshold, not a temperature: not shown
  // and the processor is told once: core by core when the system says so, as one figure of the controller otherwise
  const byCore = hostTemps.some((x) => isCpuChip(x.chip, x.chipName))
  const air = airNames(ipmiTemps.filter((x) => x.value >= 0)).filter((x) => !byCore || !/^cpu\s*\d*(\s*temp)?$/i.test(x.name))

  return (
    <div className="bg-surface border border-border rounded-xl p-4 h-full flex flex-col">
      <div className="flex items-center gap-2 mb-3">
        <Thermometer size={16} className="ic-thermal" />
        <span className="text-text-primary  text-sm font-medium">
          {t('title')}
        </span>
        {maxTemp >= 65 && (
          <AlertTriangle size={12} className="text-yellow-400 ml-1" />
        )}
      </div>

      <div className="flex flex-col gap-4">
      {nothing && (
        <div className="text-xs text-text-muted py-6 text-center">
          {t('noData')}
        </div>
      )}

      {/* the air and what else the BMC measures: one value is a large line on top, several share a row */}
      {air.length > 0 && (
        <div className={air.length > 1 ? 'grid gap-x-4 gap-y-3 grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))]' : ''}>
          {air.map((x, i) => (
            <div key={`ipmi-${i}`} className="min-w-0">
              <div className={air.length > 1 ? 'mb-1' : 'flex items-center justify-between mb-1'}>
                <span className="text-text-muted text-xs flex items-center gap-1.5 min-w-0">
                  {air.length === 1 && <Thermometer size={14} className="shrink-0" />}<span className="truncate" title={x.name}>{x.name}</span>
                </span>
                <span className={`block text-xl font-mono font-semibold ${tempColor(x.value)}`}>{x.value}°C</span>
              </div>
              <div className="w-full bg-background rounded-full h-1.5 overflow-hidden"><Fill value={x.value} /></div>
            </div>
          ))}
        </div>
      )}

      {/* one processor with many cores: across the card in two columns rather than down it in one */}
      {wide.map(([chip, sensors]) => {
        const pkg = sensors.filter((x) => /package|tctl|tdie/i.test(x.label)), cores = sensors.filter((x) => !pkg.includes(x))
        return (
          <div key={chip}>
            <ChipName>{labels.get(chip)}</ChipName>
            {pkg.map((x) => <SensorRow key={x.sensor} s={x} width={labelWidth(sensors)} />)}
            {cores.length <= 20 && wide.length === 1 ? (
              <div className="grid grid-flow-col grid-cols-2 gap-x-6" style={{ gridTemplateRows: `repeat(${Math.ceil(cores.length / 2)}, auto)` }}>
                {cores.map((x) => <SensorRow key={x.sensor} s={x} width={labelWidth(cores)} />)}
              </div>
            ) : (
              <div className="grid gap-x-3 gap-y-0.5 grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] font-mono text-body">
                {cores.map((x) => (
                  <span key={x.sensor} className="flex justify-between gap-1"><span className="text-text-muted text-xs">{sensorName(x)}</span><span className={tempColor(x.value)}>{x.value.toFixed(0)}°</span></span>
                ))}
              </div>
            )}
          </div>
        )
      })}

      {/* a column per chip, its name centred above it; as many side by side as the card has room for */}
      {columns.length > 0 && (
        <div className={`grid gap-x-8 gap-y-4 grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]`}>
          {columns.map(([chip, sensors]) => (
            <div key={chip} className="min-w-0 flex flex-col">
              <ChipName>{labels.get(chip)}</ChipName>
              {sensors.map((x) => <SensorRow key={x.sensor} s={x} width={labelWidth(sensors)} />)}
            </div>
          ))}
        </div>
      )}

      </div>
    </div>
  )
}
