// Physical disks as an agent or a management controller tells of them (agent/disks.go, agent/sources_bmc_disks.go) —
// above all those behind a RAID controller, which the operating system never sees. The figures are stored under the
// names smartctl_exporter uses, so every page that shows disks shows these too.

import type { MetricLine } from '@/lib/sourceReadings'

export interface DiskReading {
  name: string; model: string; serial: string; sizeBytes: number
  media: string; protocol: string; rpm: number
  /** the controller it stands behind; the bay by the number printed on the server */
  raid: string; bay: number | null
  health: 'ok' | 'warn' | 'fail' | null
  tempC: number | null; hours: number | null; lifeLeft: number | null
  reallocated: number | null; pending: number | null; uncorrectable: number | null; crc: number | null; loadCycles: number | null
}

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max) : '')
const inside = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : null)

/** Checked before it is kept: what is not a figure, or cannot be one, is left out rather than guessed. */
export function normalizeDisks(v: unknown): DiskReading[] {
  return (Array.isArray(v) ? v : []).slice(0, 256).map((x) => (x && typeof x === 'object' ? x : {}) as Record<string, unknown>).flatMap((d): DiskReading[] => {
    const name = text(d.name, 64), serial = text(d.serial, 120)
    if (!name || !serial) return []
    const bay = inside(d.bay, 0, 255), big = (k: string) => inside(d[k], 0, Number.MAX_SAFE_INTEGER)
    return [{
      name, serial, model: text(d.model, 120), sizeBytes: big('sizeBytes') ?? 0,
      media: ['hdd', 'ssd', 'nvme'].find((m) => m === d.media) ?? '', protocol: ['ATA', 'SAS', 'NVMe'].find((p) => p === d.protocol) ?? '',
      rpm: inside(d.rpm, 0, 100_000) ?? 0, raid: text(d.raid, 64), bay: bay !== null && Number.isInteger(bay) ? bay : null,
      health: (['ok', 'warn', 'fail'] as const).find((h) => h === d.health) ?? null,
      tempC: inside(d.tempC, 1, 150), hours: inside(d.hours, 0, 1e6), lifeLeft: inside(d.lifeLeft, 0, 100),
      reallocated: big('reallocated'), pending: big('pending'), uncorrectable: big('uncorrectable'), crc: big('crc'), loadCycles: big('loadCycles'),
    }]
  })
}

/** One disk under two names of different length: a controller's tool cuts a long serial off after eight characters. */
export function sameSerial(a: string | undefined, b: string | undefined): boolean {
  const [x, y] = [a, b].map((s) => (s ?? '').replace(/\s+/g, '').toUpperCase()).sort((p, q) => p.length - q.length)
  return x !== '' && (x === y || (x.length >= 8 && y.startsWith(x)))
}

const ATTRIBUTES: [keyof DiskReading, string, string, 'raw' | 'value'][] = [
  ['reallocated', '5', 'Reallocated_Sector_Ct', 'raw'], ['pending', '197', 'Current_Pending_Sector', 'raw'],
  ['uncorrectable', '187', 'Reported_Uncorrect', 'raw'], ['crc', '199', 'UDMA_CRC_Error_Count', 'raw'],
  ['loadCycles', '193', 'Load_Cycle_Count', 'raw'], ['lifeLeft', '231', 'SSD_Life_Left', 'value'],
]

export function diskMetrics(list: DiskReading[]): MetricLine[] {
  const out: MetricLine[] = []
  for (const d of list) {
    const device = { device: d.name }
    const put = (name: string, value: number | null, labels: Record<string, string> = {}) => {
      if (value !== null) out.push({ name, labels: { ...device, ...labels }, value })
    }
    put('smartctl_device', 1, {
      model_name: d.model || '?', serial_number: d.serial, protocol: d.protocol === 'SAS' ? 'SCSI' : d.protocol,
      ...(d.raid ? { raid: d.raid } : {}), ...(d.bay !== null ? { bay: String(d.bay) } : {}),
    })
    // "warn" is a disk that still passes and is worth a look: said apart, under a name smartctl_exporter does not use
    if (d.health === 'warn') put('smartctl_device_warning', 1)
    put('smartctl_device_smart_status', d.health === null ? null : d.health === 'fail' ? 0 : 1)
    put('smartctl_device_temperature', d.tempC, { temperature_type: 'current' })
    put('smartctl_device_power_on_seconds', d.hours === null ? null : d.hours * 3600)
    put('smartctl_device_capacity_bytes', d.sizeBytes || null)
    put('smartctl_device_rotation_rate', d.media === 'hdd' ? d.rpm || null : d.media ? 0 : null)
    for (const [key, attribute_id, attribute_name, attribute_value_type] of ATTRIBUTES) put('smartctl_device_attribute', d[key] as number | null, { attribute_id, attribute_name, attribute_value_type })
  }
  return out
}
