// What a collector's readings mean, without a database or a network: a Proxmox host turned into the snapshot a server
// would have sent about itself and into its figures; a switch into a device and the figures of its ports.
//
// The figures go to the hub's own store under the names the exporters use wherever they mean exactly the same
// (memory, load, a file system, a disk's temperature), so every page that reads a server reads this one too. Where a
// host answers with a ready figure instead of a counter — its CPU, its network — the name is CMD's own (cmd_node_*).

import { sensorName } from '@/lib/ironVoice'
import type { BmcData, BmcSensor, StoredSource, SwitchPort } from './sourceStore'
import { answerOf } from './sourceStore'
import type { PveDisk } from './proxmox'
import { VIRTUAL_DISK } from './registry/snapshot'

export interface MetricLine { name: string; labels: Record<string, string>; value: number }

const esc = (v: string) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ')

/** Prometheus text, every line stamped with whose figures these are. */
export function exposition(lines: MetricLine[], stamp: Record<string, string>, at: number): string {
  return lines.filter((l) => Number.isFinite(l.value)).map((l) => {
    const labels = Object.entries({ ...l.labels, ...stamp }).map(([k, v]) => `${k}="${esc(v)}"`).join(',')
    return `${l.name}{${labels}} ${l.value} ${at}`
  }).join('\n')
}

/** The samples an exporter source brought (only CMD's own metrics, cmd_*), as lines to store again under the
 *  source's name. Their own timestamps are dropped: the reading is stamped with when it was taken. */
export function exporterLines(text: string, max = 20000): MetricLine[] {
  const out: MetricLine[] = []
  for (const raw of text.split('\n')) {
    if (out.length >= max) break
    const m = /^(cmd_[A-Za-z0-9_:]*)(?:\{(.*)\})?\s+(\S+)(?:\s+-?\d+)?\s*$/.exec(raw.trim())
    if (!m) continue
    const value = Number(m[3])
    if (!Number.isFinite(value)) continue
    const labels: Record<string, string> = {}
    const re = /([A-Za-z_][A-Za-z0-9_]*)="((?:[^"\\]|\\.)*)"/g
    for (let l = re.exec(m[2] ?? ''); l; l = re.exec(m[2] ?? '')) labels[l[1]] = l[2].replace(/\\(.)/g, (_x, c: string) => (c === 'n' ? ' ' : c))
    out.push({ name: m[1], labels, value })
  }
  return out
}

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {})
const rows = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : [])
const num = (v: unknown): number => (v === null || v === undefined || v === '' ? NaN : Number(v))

// ── SMART as Proxmox passes it on ──

export interface SmartReading {
  ok: boolean | null
  tempC: number | null
  hours: number | null
  /** normalised values and raw ones by attribute id (ATA) */
  attributes: { id: number; name: string; value: number; raw: number }[]
}

const firstNumber = (s: string): number => Number(/-?\d[\d,]*/.exec(s)?.[0].replace(/,/g, '') ?? NaN)
const finite = (n: number): number | null => (Number.isFinite(n) ? n : null)

/** `/disks/smart` gives a table for an ATA disk, and what smartctl printed for SAS and NVMe. */
export function parseSmart(raw: unknown): SmartReading | null {
  const o = obj(raw)
  const health = typeof o.health === 'string' ? o.health.toUpperCase() : ''
  const ok = /PASS|^OK$/.test(health) ? true : /FAIL/.test(health) ? false : null
  const attributes = rows(o.attributes).map((a) => ({
    id: num(a.id), name: String(a.name ?? '').trim(), value: num(a.value), raw: firstNumber(String(a.raw ?? '')),
  })).filter((a) => Number.isFinite(a.id))
  const text = typeof o.text === 'string' ? o.text : ''
  if (ok === null && !attributes.length && !text) return null
  const by = (id: number) => attributes.find((a) => a.id === id)?.raw ?? NaN
  const line = (re: RegExp) => { const m = re.exec(text); return m ? firstNumber(m[1]) : NaN }
  const temp = [by(194), by(190), line(/^(?:Current Drive Temperature|Temperature):\s*(.+)$/m)].find((x) => x > 0 && x < 150)
  const hours = [by(9), line(/^(?:Power On Hours|\s*Accumulated power on time, hours:minutes)[:\s]\s*(.+)$/m), line(/number of hours powered up\s*=\s*(.+)$/m)].find((x) => x >= 0)
  // smartctl describes an NVMe's wear as what is used up
  const used = line(/^Percentage Used:\s*(.+)$/m)
  if (Number.isFinite(used)) attributes.push({ id: 231, name: 'SSD_Life_Left', value: Math.max(0, 100 - used), raw: Math.max(0, 100 - used) })
  return { ok, tempC: finite(temp ?? NaN), hours: finite(hours ?? NaN), attributes }
}

// ── a Proxmox host ──

const short = (devpath: string) => devpath.replace(/^\/dev\//, '')

/** Disks with a serial of their own; what a RAID controller presents has one too and is told apart by its model. */
export function pveDisks(readings: StoredSource['readings'], node: string): PveDisk[] {
  return (rows(answerOf(readings, `/nodes/${node}/disks/list`)) as unknown as PveDisk[]).filter((d) => typeof d.devpath === 'string')
}

/** The host's sockets. Proxmox tells their MAC only inside another name of the same card (enx020000000020). */
function pvePorts(readings: StoredSource['readings'], node: string): { name: string; mac: string; state: string }[] {
  return rows(answerOf(readings, `/nodes/${node}/network`)).filter((n) => n.type === 'eth').flatMap((n) => {
    const names = [n.iface, ...(Array.isArray(n.altnames) ? n.altnames : [])].filter((x): x is string => typeof x === 'string')
    const hex = names.map((x) => /^enx([0-9a-f]{12})$/.exec(x)?.[1]).find(Boolean)
    return hex ? [{ name: String(n.iface), mac: hex.replace(/(..)(?=.)/g, '$1:'), state: n.active ? 'up' : 'down' }] : []
  }).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
}

// ── the host's own kernel, as a collector in a container of it sees it (agent/hostfigures.go) ──

export interface HostFigures {
  cpus: { cpu: number; idleUs: number }[]
  temps: { chip: string; name: string; sensor: string; label: string; celsius: number }[]
  disks: { name: string; reads: number; readBytes: number; writes: number; writeBytes: number; sata: string; rpm: number; form: string }[]
  datasets: { pool: string; dataset: string; reads: number; readBytes: number; writes: number; writeBytes: number }[]
}

/** What a collector sent about the kernel under it, checked before it is used. Null — it does not sit on this host. */
export function normalizeHostFigures(v: unknown): HostFigures | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const o = obj(v)
  const io = (d: Obj) => ({ reads: count(d.reads), readBytes: count(d.readBytes), writes: count(d.writes), writeBytes: count(d.writeBytes) })
  return {
    cpus: rows(o.cpus).slice(0, 1024).filter((c) => Number.isInteger(c.cpu) && num(c.cpu) >= 0 && num(c.idleUs) >= 0).map((c) => ({ cpu: num(c.cpu), idleUs: num(c.idleUs) })),
    temps: rows(o.temps).slice(0, 256).map((t) => ({ chip: text(t.chip, 64), name: text(t.name, 32), sensor: text(t.sensor, 32), label: text(t.label, 64), celsius: num(t.celsius) }))
      // a sensor that is not wired says -128, 0 or 255
      .filter((t) => t.chip && t.sensor && t.celsius > 0 && t.celsius < 150),
    disks: rows(o.disks).slice(0, 256).map((d) => ({ name: text(d.name, 32), ...io(d), sata: text(d.sata, 16), rpm: count(d.rpm, 100_000), form: text(d.form, 16) })).filter((d) => /^[a-z0-9]+$/.test(d.name)),
    datasets: rows(o.datasets).slice(0, 500).map((d) => ({ pool: text(d.pool, 128), dataset: text(d.dataset, 256), ...io(d) })).filter((d) => d.pool && d.dataset),
  }
}

/** The same figures under the names node_exporter gives them. */
export function hostMetrics(h: HostFigures): MetricLine[] {
  const out: MetricLine[] = h.cpus.map((c) => ({ name: 'node_cpu_seconds_total', labels: { cpu: String(c.cpu), mode: 'idle' }, value: c.idleUs / 1e6 }))
  const chips = new Map<string, string>()
  for (const t of h.temps) {
    const labels = { chip: t.chip, sensor: t.sensor }
    out.push({ name: 'node_hwmon_temp_celsius', labels, value: t.celsius })
    if (t.label) out.push({ name: 'node_hwmon_sensor_label', labels: { ...labels, label: t.label }, value: 1 })
    if (t.name) chips.set(t.chip, t.name)
  }
  for (const [chip, chip_name] of chips) out.push({ name: 'node_hwmon_chip_names', labels: { chip, chip_name }, value: 1 })
  for (const d of h.disks) {
    const labels = { device: d.name }
    out.push(
      { name: 'node_disk_reads_completed_total', labels, value: d.reads }, { name: 'node_disk_read_bytes_total', labels, value: d.readBytes },
      { name: 'node_disk_writes_completed_total', labels, value: d.writes }, { name: 'node_disk_written_bytes_total', labels, value: d.writeBytes },
    )
  }
  for (const d of h.datasets) {
    const labels = { zpool: d.pool, dataset: d.dataset }
    out.push(
      { name: 'node_zfs_zpool_dataset_reads', labels, value: d.reads }, { name: 'node_zfs_zpool_dataset_nread', labels, value: d.readBytes },
      { name: 'node_zfs_zpool_dataset_writes', labels, value: d.writes }, { name: 'node_zfs_zpool_dataset_nwritten', labels, value: d.writeBytes },
    )
  }
  return out
}

// ── the host's network ──

/** the question whose answer has it: every counter of the node and its guests, for this moment only. Used and thrown
 *  away — a page has no use for it */
export const PVE_EXPORT = '/cluster/metrics/export?local-only=1&history=0'

export interface NetCounters { at: number; in: number; out: number }

/** The bytes through the node's cards since it started, and when Proxmox counted them (seconds). */
export function pveNetCounters(answer: unknown, node: string): NetCounters | null {
  const list = rows(Array.isArray(answer) ? answer : obj(answer).data).filter((x) => x.id === `node/${node}`)
  const of = (metric: string) => list.find((x) => x.metric === metric)
  const a = of('net_in'), b = of('net_out')
  const c = { at: num(a?.timestamp), in: num(a?.value), out: num(b?.value) }
  return Object.values(c).every(Number.isFinite) ? c : null
}

export interface NetRate { in: number; out: number }

/** Bytes a second between two counts; null when they cannot be compared: a restart, or the same count twice. */
export function netRate(before: NetCounters | undefined, now: NetCounters): NetRate | null {
  const s = before ? now.at - before.at : 0
  if (!before || s <= 0 || s > 300 || now.in < before.in || now.out < before.out) return null
  return { in: (now.in - before.in) / s, out: (now.out - before.out) / s }
}

export function pveMetrics(readings: StoredSource['readings'], node: string, now: number, host: HostFigures | null = null, net: NetRate | null = null): MetricLine[] {
  const out: MetricLine[] = []
  const add = (name: string, value: number, labels: Record<string, string> = {}) => { if (Number.isFinite(value)) out.push({ name, labels, value }) }
  const s = obj(answerOf(readings, `/nodes/${node}/status`))
  const mem = obj(s.memory), swap = obj(s.swap), root = obj(s.rootfs)
  add('node_memory_MemTotal_bytes', num(mem.total))
  add('node_memory_MemAvailable_bytes', num(mem.total) - num(mem.used))
  add('node_memory_SwapTotal_bytes', num(swap.total))
  add('node_memory_SwapFree_bytes', num(swap.free))
  add('node_boot_time_seconds', Math.floor(now / 1000) - num(s.uptime))
  const load = Array.isArray(s.loadavg) ? s.loadavg : []
  add('node_load1', num(load[0])); add('node_load5', num(load[1])); add('node_load15', num(load[2]))
  add('node_filesystem_size_bytes', num(root.total), { mountpoint: '/', fstype: 'root', device: 'rootfs' })
  add('node_filesystem_avail_bytes', num(root.avail), { mountpoint: '/', fstype: 'root', device: 'rootfs' })
  // Without the counters above, the host's network is only in its own history, a minute behind: the last point that is
  // filled in. Its CPU is taken from there too: /status counts from the previous question to the same worker of
  // Proxmox, and says 0 to the first.
  const last = rows(answerOf(readings, `/nodes/${node}/rrddata`, { timeframe: 'hour' })).filter((p) => p.netin !== undefined && p.netin !== null).pop()
  if (net || last) {
    add('cmd_node_network_receive_bytes_per_second', net ? net.in : num(last?.netin))
    add('cmd_node_network_transmit_bytes_per_second', net ? net.out : num(last?.netout))
  }
  add('cmd_node_cpu_percent', num(last?.cpu ?? s.cpu) * 100)
  add('up', 1, { job: 'cmd-source' })
  if (host) out.push(...hostMetrics(host))

  for (const d of pveDisks(readings, node)) {
    const smart = parseSmart(answerOf(readings, `/nodes/${node}/disks/smart`, { disk: d.devpath }))
    if (!smart || !d.serial) continue
    const device = short(d.devpath)
    const L = { device }
    const own = host?.disks.find((x) => x.name === device)
    // smartctl prints a SAS disk as text and an ATA one as a table; which of the two it is shows by that
    const protocol = d.type === 'nvme' ? 'NVMe' : smart.attributes.length ? 'ATA' : 'SCSI'
    add('smartctl_device', 1, {
      ...L, model_name: (d.model ?? '').replace(/_/g, ' '), serial_number: d.serial, interface: d.type === 'nvme' ? 'nvme' : protocol === 'ATA' ? 'sat' : 'scsi', protocol,
      ...(own?.sata ? { sata_version: own.sata } : {}), ...(own?.form ? { form_factor: own.form } : {}),
    })
    const rpm = own?.rpm || num(d.rpm)
    if (rpm > 0 && d.type !== 'ssd') add('smartctl_device_rotation_rate', rpm, L)
    add('smartctl_device_capacity_bytes', num(d.size), L)
    if (smart.ok !== null) add('smartctl_device_smart_status', smart.ok ? 1 : 0, L)
    if (smart.tempC !== null) add('smartctl_device_temperature', smart.tempC, { ...L, temperature_type: 'current' })
    if (smart.hours !== null) add('smartctl_device_power_on_seconds', smart.hours * 3600, L)
    for (const a of smart.attributes) {
      const A = { ...L, attribute_id: String(a.id), attribute_name: a.name }
      add('smartctl_device_attribute', a.raw, { ...A, attribute_value_type: 'raw' })
      add('smartctl_device_attribute', a.value, { ...A, attribute_value_type: 'value' })
    }
  }
  return out
}

/** The running guests of a node: their load, and the counters their network and disk rates come from. */
export function guestMetrics(readings: StoredSource['readings'], node: string): MetricLine[] {
  const out: MetricLine[] = []
  for (const type of ['lxc', 'qemu']) {
    for (const g of rows(answerOf(readings, `/nodes/${node}/${type}`))) {
      if (g.status !== 'running' || !Number.isInteger(num(g.vmid))) continue
      const labels = { vmid: String(num(g.vmid)) }
      for (const [name, value] of [
        ['cmd_guest_cpu_ratio', g.cpu], ['cmd_guest_receive_bytes_total', g.netin], ['cmd_guest_transmit_bytes_total', g.netout],
        ['cmd_guest_disk_read_bytes_total', g.diskread], ['cmd_guest_disk_written_bytes_total', g.diskwrite],
      ] as const) if (value !== undefined && value !== null && Number.isFinite(num(value))) out.push({ name, labels, value: num(value) })
    }
  }
  return out
}

export interface SourceSystem { vendor?: unknown; model?: unknown; serial?: unknown; uuid?: unknown; kind?: unknown }

/** The snapshot this host would have sent, had an agent been on it (lib/registry/snapshot.ts, version 5). */
/** Proxmox says which processors and how many sockets of them; of the memory it knows only the sum, which is no part. */
function pveProcessors(v: unknown): unknown[] {
  const c = obj(v), n = count(c.sockets, 16), model = text(c.model, 120)
  return model ? Array.from({ length: n }, (_, i) => ({ kind: 'cpu', slot: `CPU${i + 1}`, model })) : []
}

export function pveSnapshot(readings: StoredSource['readings'], node: string, now: number, system?: SourceSystem, enclosures?: unknown, slots?: unknown): unknown {
  const s = obj(answerOf(readings, `/nodes/${node}/status`))
  const version = String(s.pveversion ?? '').replace(/^pve-manager\//, '').split('/')[0]
  return {
    version: 5,
    capturedAt: new Date(now).toISOString(),
    agent: {},
    host: { hostname: node, device: '', os: version ? `Proxmox VE ${version}` : 'Proxmox VE' },
    ...(system ? { system } : {}),
    ...(enclosures ? { enclosures } : {}),
    ...(slots ? { slots } : {}),
    parts: pveProcessors(s.cpuinfo),
    interfaces: pvePorts(readings, node),
    disks: pveDisks(readings, node).filter((d) => d.serial && d.serial !== 'unknown' && !VIRTUAL_DISK.test(d.model ?? '')).map((d) => {
      const smart = parseSmart(answerOf(readings, `/nodes/${node}/disks/smart`, { disk: d.devpath }))
      return {
        name: short(d.devpath), model: (d.model ?? '').replace(/_/g, ' '), serial: d.serial,
        wwn: d.wwn && d.wwn !== 'unknown' ? d.wwn : '', sizeBytes: num(d.size) || 0,
        ...(smart && smart.ok !== null ? { health: smart.ok ? 'ok' : 'fail' } : {}),
      }
    }),
  }
}

// ── a switch ──

/** Sockets on the front, in the order they are numbered: ethernetCsmacd and its gigabit cousins, not VLANs, trunks
 *  or the switch's own loopback. */
const ETHERNET = new Set([6, 62, 69, 117])
export const facePorts = (ports: SwitchPort[]): SwitchPort[] =>
  ports.filter((p) => ETHERNET.has(p.type) && !/^(vlan|trk|lag|po|bridge|loopback|lo|mgmt|oob|cpu)/i.test(p.name)).sort((a, b) => a.index - b.index)

export function switchMetrics(ports: SwitchPort[], uptime: number): MetricLine[] {
  const out: MetricLine[] = [
    { name: 'cmd_switch_uptime_seconds', labels: {}, value: uptime },
  ]
  for (const p of facePorts(ports)) {
    const labels = { port: p.name || String(p.index), ifindex: String(p.index) }
    out.push(
      { name: 'cmd_port_up', labels, value: p.up ? 1 : 0 },
      { name: 'cmd_port_speed_bits', labels, value: p.up ? p.mbps * 1e6 : 0 },
      { name: 'cmd_port_receive_bytes_total', labels, value: p.in },
      { name: 'cmd_port_transmit_bytes_total', labels, value: p.out },
    )
  }
  return out
}

const MAC = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const count = (v: unknown, max = Number.MAX_SAFE_INTEGER) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.min(n, max) : 0 }

/** What a collector sent about a switch, checked before it is kept. */
const vlanId = (v: unknown) => { const n = num(v); return Number.isInteger(n) && n > 0 && n < 4095 ? n : null }

export function normalizeSwitch(v: unknown): { uptime: number; ports: SwitchPort[]; learned: Record<string, string[]> | null; vlans?: { id: number; name: string }[] } | null {
  const o = obj(v)
  if (!Array.isArray(o.ports)) return null
  const ports = rows(o.ports).slice(0, 1024).map((p) => ({
    index: count(p.index), name: text(p.name, 64), alias: text(p.alias, 64), mac: MAC.test(text(p.mac, 17)) ? text(p.mac, 17) : '',
    type: count(p.type), admin: p.admin === true, up: p.up === true, mbps: count(p.mbps, 1e6), in: count(p.in), out: count(p.out),
    ...(p.medium === 'rj45' || p.medium === 'sfp' ? { medium: p.medium as 'rj45' | 'sfp' } : {}),
    ...(vlanId(p.vlan) ? { vlan: vlanId(p.vlan) as number } : {}),
    ...(Array.isArray(p.tagged) && p.tagged.length ? { tagged: p.tagged.flatMap((x) => vlanId(x) ?? []).slice(0, 4094).sort((a, b) => a - b) } : {}),
    ...(p.poe === 'off' || p.poe === 'on' || p.poe === 'feeding' ? { poe: p.poe as SwitchPort['poe'] } : {}),
    ...(p.own === true ? { own: true } : {}),
  })).filter((p) => p.index > 0)
  let learned: Record<string, string[]> | null = null
  if (o.learned && typeof o.learned === 'object') {
    learned = {}
    for (const [k, list] of Object.entries(o.learned as Obj)) {
      if (/^\d+$/.test(k) && Array.isArray(list)) learned[k] = list.filter((m): m is string => typeof m === 'string' && MAC.test(m)).slice(0, 4096)
    }
  }
  const vlans = rows(o.vlans).slice(0, 4094).flatMap((x) => { const id = vlanId(x.id); return id ? [{ id, name: text(x.name, 64) }] : [] })
  return { uptime: count(o.uptime), ports, learned, ...(vlans.length ? { vlans } : {}) }
}

// ── a management controller ──

const BMC_TYPES = ['temp', 'fan', 'volt', 'amp', 'watt'] as const

/** What a collector sent about a controller, checked before it is kept. */
export function normalizeBmc(v: unknown): BmcData | null {
  const o = obj(v)
  if (!Array.isArray(o.sensors)) return null
  const sensors = rows(o.sensors).slice(0, 512).flatMap((s): BmcSensor[] => {
    const type = BMC_TYPES.find((x) => x === s.type), value = num(s.value), name = text(s.name, 64)
    return type && name && Number.isFinite(value) ? [{ id: count(s.id), name, type, value, state: s.state === 1 || s.state === 2 ? s.state : 0 }] : []
  })
  return {
    via: o.via === 'redfish' ? 'redfish' : 'ipmi', vendor: text(o.vendor, 120), model: text(o.model, 120), serial: text(o.serial, 120),
    firmware: text(o.firmware, 64), power: typeof o.power === 'boolean' ? o.power : null, sensors,
  }
}

/** The figures under the names ipmi_exporter gives them, so every page that reads a server's iron reads these. */
const BMC_METRIC: Record<BmcSensor['type'], [string, string]> = {
  temp: ['ipmi_temperature_celsius', 'ipmi_temperature_state'], fan: ['ipmi_fan_speed_rpm', 'ipmi_fan_speed_state'],
  volt: ['ipmi_voltage_volts', 'ipmi_voltage_state'], amp: ['ipmi_current_amperes', 'ipmi_current_state'], watt: ['ipmi_power_watts', 'ipmi_power_state'],
}

export function bmcMetrics(b: BmcData): MetricLine[] {
  // two sensors the names of which come out the same stay two
  const taken = new Set<string>()
  const nameOf = (s: BmcSensor) => { const n = sensorName(s.name), k = `${s.type} ${n}`; if (taken.has(k)) return s.name; taken.add(k); return n }
  const out: MetricLine[] = b.power === null ? [] : [{ name: 'ipmi_chassis_power_state', labels: {}, value: b.power ? 1 : 0 }]
  for (const s of b.sensors) {
    const labels = { id: String(s.id), name: nameOf(s) }
    out.push({ name: BMC_METRIC[s.type][0], labels, value: s.value }, { name: BMC_METRIC[s.type][1], labels, value: s.state })
  }
  return out
}
