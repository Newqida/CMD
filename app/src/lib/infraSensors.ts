// The iron's sensors for servers that report through an agent, in the shape the single-site hardware drawing
// already reads (HwServer): fans, power, inlet temperature, the power supplies, every disk's SMART, the ports'
// link and traffic. The agent's vmagent pushes what ipmi_exporter, smartctl_exporter and node_exporter say on
// that server (agent/install-hw-exporters.sh), stamped with `cmd_host`; this asks for all servers at once.
//
// A server with none of these exporters gets nothing here — its drawing keeps what its snapshot says (links,
// disks present). Never a zero for a reading nobody took.

import { sameSerial } from '@/lib/diskReadings'
import { query, type PromInstantResult } from '@/lib/collect/prom'
import { oneVoice } from '@/lib/ironVoice'
import { rate } from '@/lib/collect/rate'
import { prometheusConfigured } from '@/lib/inventory'
import { collectSmart, type SmartDisk } from '@/lib/collect/collectors/monitoring'
import type { HwBay, HwNic, HwServer } from '@/lib/collect/collectors/hardware'
import { disksByBay, type MachineLive } from '@/lib/rackDrawing'

export interface SensorHost {
  /** cmd_host the agent's series carry */
  host: string
  live?: MachineLive
  /** the first bay number of the drawing and how many bays it has — where the disks go, in order */
  firstBay: number
  bayCount: number
  /** the label of the rear ports on the drawing (Gb, eth …) */
  nicPrefix: string
}

const num = (r: PromInstantResult | undefined): number | null => {
  if (!r) return null
  const v = Number(r.value[1])
  return Number.isFinite(v) ? v : null
}
// escaped for the pattern, then for the PromQL string it stands in: one backslash before a dot is refused by the store
const esc = (s: string) => s.replace(/[\\.+*?()|[\]{}^$]/g, '\\$&').replace(/[\\"]/g, '\\$&')

/** "FAN MOD 1A RPM", "Fan1A", "Fan 1A" → "1A": what InsideFans groups by module number */
export const fanName = (name: string) => name.replace(/^fan\s*(mod(ule)?)?\s*/i, '').replace(/\s*rpm$/i, '').trim() || name
const AMBIENT = /ambient|inlet|intake|system board inlet/i
const TOTAL_POWER = /system level|total|pwr consumption|power meter/i

/** Which network ports have a link this minute, by host and by the port's name. */
export async function linksNow(hosts: string[]): Promise<Map<string, Map<string, boolean>>> {
  const out = new Map<string, Map<string, boolean>>()
  if (!hosts.length || !prometheusConfigured()) return out
  for (const r of await query(`node_network_up{cmd_host=~"${hosts.map(esc).join('|')}"}`).catch(() => [])) {
    const { cmd_host: host, device } = r.metric
    if (!host || !device) continue
    out.set(host, (out.get(host) ?? new Map<string, boolean>()).set(device, r.value[1] === '1'))
  }
  return out
}

/**
 * HwServer of each host that has any of the readings, each disk joined to its SMART by serial, then by device name.
 */
export async function sensorsOf(hosts: SensorHost[]): Promise<Map<string, HwServer>> {
  const out = new Map<string, HwServer>()
  if (!hosts.length || !prometheusConfigured()) return out
  const sel = `cmd_host=~"${hosts.map((h) => esc(h.host)).join('|')}"`
  const q = (expr: string) => query(expr).catch(() => [] as PromInstantResult[])
  const [fan, fanSt, amps, volts, temps, watts, chassis, cpu, mem, nicUp, nicSpeed, rx, tx, nicInfo, rio, wio, smart] = await Promise.all([
    q(`ipmi_fan_speed_rpm{${sel}}`).then(oneVoice),
    q(`ipmi_fan_speed_state{${sel}}`).then(oneVoice),
    q(`ipmi_current_amperes{${sel}}`).then(oneVoice),
    q(`ipmi_voltage_volts{${sel},name=~"(?i).*(psu|ps[0-9]|voltage [0-9]).*"}`).then(oneVoice),
    q(`ipmi_temperature_celsius{${sel}}`).then(oneVoice),
    q(`ipmi_power_watts{${sel}}`).then(oneVoice),
    q(`ipmi_chassis_power_state{${sel}}`).then(oneVoice),
    q(`1 - avg by (cmd_host) (${rate(`node_cpu_seconds_total{${sel},mode="idle"}`, 'now')}) or max by (cmd_host) (cmd_node_cpu_percent{${sel}}) / 100`),
    q(`1 - node_memory_MemAvailable_bytes{${sel}} / node_memory_MemTotal_bytes{${sel}}`),
    q(`node_network_up{${sel}}`),
    q(`node_network_speed_bytes{${sel}}`),
    q(rate(`node_network_receive_bytes_total{${sel}}`, 'now')),
    q(rate(`node_network_transmit_bytes_total{${sel}}`, 'now')),
    q(`node_network_info{${sel}}`),
    q(rate(`node_disk_reads_completed_total{${sel}}`, 'now')),
    q(rate(`node_disk_writes_completed_total{${sel}}`, 'now')),
    collectSmart().then((s) => s.disks).catch(() => [] as SmartDisk[]),
  ])

  for (const h of hosts) {
    const mine = (rows: PromInstantResult[]) => rows.filter((r) => r.metric.cmd_host === h.host)
    const byDev = (rows: PromInstantResult[], dev: string) => mine(rows).find((r) => r.metric.device === dev)
    const disksSmart = smart.filter((d) => d.host === h.host)
    const fans = mine(fan)
      .sort((a, b) => (a.metric.name ?? '').localeCompare(b.metric.name ?? '', undefined, { numeric: true }))
      .map((r) => ({ name: fanName(r.metric.name ?? r.metric.id ?? '?'), rpm: num(r) ?? 0, ok: (mine(fanSt).find((s) => s.metric.id === r.metric.id)?.value[1] ?? '0') === '0' }))
    const w = mine(watts)
    const total = num(w.find((r) => TOTAL_POWER.test(r.metric.name ?? '')) ?? w[0])
    const ambient = num(mine(temps).find((r) => AMBIENT.test(r.metric.name ?? '')))
    // the supplies: one current reading each (PS1 Current 1 …), their voltage by the same number when there is one
    const a = mine(amps).filter((r) => /ps\s*\d|psu|current \d/i.test(r.metric.name ?? '')).sort((x, y) => (x.metric.name ?? '').localeCompare(y.metric.name ?? '', undefined, { numeric: true }))
    const v = mine(volts).sort((x, y) => (x.metric.name ?? '').localeCompare(y.metric.name ?? '', undefined, { numeric: true }))
    const psus = a.map((r, i) => {
      const av = num(r) ?? 0
      const vv = num(v[i]) ?? 0
      return { n: i + 1, amps: av, volts: vv, watts: Math.round(av * vv) }
    })
    const chassisRow = mine(chassis)[0]
    const c = num(mine(cpu)[0])
    const m = num(mine(mem)[0])

    const nics: HwNic[] = (h.live?.nics ?? []).map((x, i) => {
      const sp = num(byDev(nicSpeed, x.name))
      const up = byDev(nicUp, x.name)
      return {
        dev: x.name, label: `${h.nicPrefix}${i + 1}`, up: up ? up.value[1] === '1' : x.up, lostSince: null,
        speedMbps: sp !== null && sp > 0 ? Math.round((sp * 8) / 1e6) : null,
        rxBps: num(byDev(rx, x.name)) ?? 0, txBps: num(byDev(tx, x.name)) ?? 0,
        mac: byDev(nicInfo, x.name)?.metric.address ?? null,
      }
    })

    const bays = h.live?.disks.length || disksSmart.length
      ? baysWith(h.live?.disks ?? [], h.firstBay, h.bayCount, disksSmart, h.host, (dev) => (num(byDev(rio, dev)) ?? 0) + (num(byDev(wio, dev)) ?? 0))
      : []

    const anything = fans.length || w.length || ambient !== null || disksSmart.length || c !== null || nics.some((n) => n.speedMbps !== null)
    if (!anything) continue
    out.set(h.host, {
      key: h.host, bays, fans, psus, ambientC: ambient === null ? null : Math.round(ambient), watts: total === null ? null : Math.round(total),
      powerOn: chassisRow ? chassisRow.value[1] === '1' : null,
      cpuPct: c === null ? null : Math.round(c * 1000) / 10, memPct: m === null ? null : Math.round(m * 1000) / 10,
      sda: { readBps: 0, writeBps: 0, iops: 0 }, nics, bmc: null, sas: { hba: '', ports: [], expanders: 0 }, raid: [],
    })
  }
  return out
}

function baysWith(disks: MachineLive['disks'], first: number, count: number, smart: SmartDisk[], host: string, iopsOf: (dev: string) => number): HwBay[] {
  const at = disksByBay(disks, count)
  return Array.from({ length: count }, (_, i) => {
    const bay = first + i
    const d = at.get(i)
    if (!d || d.hidden) return { bay, disk: null }
    const base: SmartDisk = (d.serial && smart.find((x) => sameSerial(x.serial, d.serial))) || smart.find((x) => x.device.replace(/^\/dev\//, '') === d.name) || {
      device: d.name, host, role: '', model: d.model || '?', serial: d.serial ?? '', smartOk: d.health !== 'fail', tempC: null,
      powerOnHours: null, wearLeftPct: null, loadCycles: null, loadCyclesRated: null, hddLifePct: null, reallocated: null, pending: null,
      uncorrectable: null, crc: null, capacityBytes: d.sizeBytes || null, exitStatus: null, protocol: '',
    }
    return { bay, disk: { ...base, bay, blockDevice: d.name, sesOk: true, raidState: null, rebuildPct: null, readBps: 0, writeBps: 0, iops: iopsOf(d.name) } }
  })
}

/** The bays of the shelves, each disk with the SMART its server reads. */
export async function shelfBays(shelves: { key: string; host: string; disks: MachineLive['disks']; firstBay: number; bayCount: number }[]): Promise<Map<string, HwBay[]>> {
  if (!shelves.length || !prometheusConfigured()) return new Map()
  const smart = await collectSmart().then((s) => s.disks).catch(() => [] as SmartDisk[])
  return new Map(shelves.map((x) => [x.key, baysWith(x.disks, x.firstBay, x.bayCount, smart.filter((d) => d.host === x.host), x.host, () => 0)]))
}
