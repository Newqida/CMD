// Collectors for the Dashboard cards — the same data
// as the Grafana dashboards "SMART", "Availability", "Gateway":
//   normal.smart   — smartctl_exporter; disk roles from the storage layout (or a disk_role label, if set)
//   normal.probes  — blackbox_exporter (Prometheus), probes job=~"blackbox-.*"
//   slow.gateway   — gateway: nginx/fail2ban/conntrack (Prometheus) + 24 h logs (Loki)

import { gatewayInstance } from '@/lib/inventory'
import { sameSerial } from '@/lib/diskReadings'
import { get } from '../store'
import { diskRoles, type StorageLayout } from '../storageLayout'
import { query, scalar, lokiQuery, type PromInstantResult } from '../prom'

const num = (v: string | undefined): number | null => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Which machine a series belongs to: a server that pushes through the agent carries cmd_host, a target the
 *  hub scrapes itself carries instance. Without this, /dev/sda of one server overwrites /dev/sda of another. */
export const hostOf = (m: Record<string, string>): string => m.cmd_host || m.instance || ''
/** One disk is a machine plus a device name, never a device name alone. */
export const diskKey = (m: Record<string, string>): string => `${hostOf(m)}|${m.device ?? ''}`

/** A disk behind a RAID controller in pass-through answers twice: as sda and as megaraid_0. The same serial in the
 *  same machine is one disk, and the plain block device is the name every other metric knows it by. */
export const uniqueDisks = (info: PromInstantResult[]): PromInstantResult[] => diskWays(info).map((w) => w[0])

/** Every disk with all the ways it is read by, the best first: as the block device it is, through its RAID controller,
 *  by the controller's own tool (raid0-bay2), by the management controller of the server (bmc-…). */
export function diskWays(info: PromInstantResult[]): PromInstantResult[][] {
  const rank = (d = '') => (d.startsWith('bmc-') ? 3 : /^raid\d/.test(d) ? 2 : BEHIND_RAID.test(d) ? 1 : 0)
  const hosts = new Map<string, PromInstantResult[][]>()
  for (const r of info) {
    const host = hostOf(r.metric), ways = hosts.get(host) ?? []
    hosts.set(host, ways)
    const same = ways.find((w) => (r.metric.serial_number ? w.some((x) => sameSerial(x.metric.serial_number, r.metric.serial_number)) : diskKey(w[0].metric) === diskKey(r.metric)))
    if (same) same.push(r)
    else ways.push([r])
  }
  return [...hosts.values()].flat().map((w) => w.sort((a, b) => rank(a.metric.device) - rank(b.metric.device)))
}
const BEHIND_RAID = /megaraid|cciss|areca|aacraid|3ware|^raid\d|^bmc-/

function byDevice(rows: PromInstantResult[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    const v = num(r.value[1])
    if (r.metric.device && v !== null) m.set(diskKey(r.metric), v)
  }
  return m
}

// ── SMART ────────────────────────────────────────────────────────────────

export interface SmartDisk {
  device: string
  /** the machine this disk is in; empty on a site whose disks all come from one host */
  host: string
  role: string
  /** which bay of what it stands in ("D3710 · 7"), where the hardware says so */
  place?: string
  /** the bay by the number printed on the server, where a RAID or a management controller tells it */
  bay?: number
  /** nobody could say whether it is well: smartOk is then only a default */
  unknown?: boolean
  /** the RAID controller it stands behind, where there is one */
  raid?: string
  /** the box says a disk is in this bay, and nothing on the server can read it: only its place is known */
  hidden?: boolean
  model: string
  serial: string
  smartOk: boolean
  /** it passes, and its controller or Windows still says it is worth a look */
  warn?: boolean
  tempC: number | null
  powerOnHours: number | null
  wearLeftPct: number | null      // normalised SSD life, 100 = new (null — no attribute / HDD)
  // HDD life by head parking: Load_Cycle_Count against the typical rating (600k for 2.5", 300k for 3.5").
  // Laptop drives in a server park their heads constantly, and that is what wears them out.
  loadCycles: number | null
  loadCyclesRated: number | null
  hddLifePct: number | null
  reallocated: number | null
  pending: number | null
  uncorrectable: number | null
  crc: number | null
  capacityBytes: number | null
  protocol: string                // ATA / SCSI / NVMe (+ SATA version, if any)
  exitStatus: number | null       // smartctl bit mask: 64 — entries in the disk error log
}

export interface SmartSnapshot {
  disks: SmartDisk[]
  /** the management controller of this server is read, and it told nothing of its disks */
  controller?: { host: string; via: string }
  summary: { total: number; failed: number; minWearLeftPct: number | null; uncorrectable: number; reallocated: number; crc: number }
}

// SSD life left: the normalised value; if it sits at 100 while raw is a plausible percentage below it — raw
function wearLeft(value: number | undefined, raw: number | undefined): number | null {
  if (value === undefined) return null
  // (raw 0 is skipped: on other drives raw of this attribute can be "used", and 0 used = 100 left)
  if (value === 100 && raw !== undefined && raw >= 1 && raw < 100) return raw
  return value
}

const ATTR = (names: string, vtype = 'raw') =>
  `max by (device, cmd_host, instance) (smartctl_device_attribute{attribute_name=~"${names}",attribute_value_type="${vtype}"})`

/** other — one machine only, by cmd_host, with its own storage layout; left out, every disk this installation knows */
export async function collectSmart(other?: { host: string; layout: StorageLayout | null }): Promise<SmartSnapshot> {
  const [rows, status, temp, poh, wear, wearRaw, realloc, pending, uncorr, crc, cap, exit, cycles, rpm, used, media, warn] = await Promise.all([
    query('smartctl_device'),
    query('smartctl_device_smart_status'),
    query('smartctl_device_temperature{temperature_type="current"}'),
    query('smartctl_device_power_on_seconds'),
    // SSD life (normalised value, 100 = new). Vendors name the attribute differently, and for some disks
    // smartctl does not know it ("Unknown_SSD_Attribute"), so we also match by number: 231 SSD Life Left, 177 Wear Leveling,
    // 202 Percent Lifetime Remaining, 169 Remaining Life. Hard drives have no such counter.
    query(`min by (device, cmd_host, instance) (smartctl_device_attribute{attribute_value_type="value",attribute_name=~"SSD_Life_Left|Wear_Leveling_Count|Percent_Lifetime_Remain|Remaining_Lifetime_Perc|Media_Wearout_Indicator"} or smartctl_device_attribute{attribute_value_type="value",attribute_id=~"231|177|202|169"})`),
    // the same attribute, raw: Phison-based SSDs (e.g. Goodram SSDPR) keep the normalised value at 100
    // and put the real percentage left into raw (231 = 73 → 73% left)
    query(`min by (device, cmd_host, instance) (smartctl_device_attribute{attribute_value_type="raw",attribute_name=~"SSD_Life_Left"} or smartctl_device_attribute{attribute_value_type="raw",attribute_id="231"})`),
    query(ATTR('Reallocated_Sector_Ct')),
    query(ATTR('Current_Pending_Sector')),
    query(ATTR('Reported_Uncorrect|Uncorrectable_Error_Cnt|Offline_Uncorrectable')),
    query(ATTR('UDMA_CRC_Error_Count|CRC_Error_Count')),
    query('smartctl_device_capacity_bytes'),
    query('smartctl_device_smartctl_exit_status'),
    query(ATTR('Load_Cycle_Count')),
    query('max by (device, cmd_host, instance) (smartctl_device_rotation_rate)'),
    // NVMe has no attributes: its life is what is left of the "percentage used" (it may pass 100), and what it
    // could not read back is counted as media errors
    query('max by (device, cmd_host, instance) (smartctl_device_percentage_used)'),
    query('max by (device, cmd_host, instance) (smartctl_device_media_errors)'),
    query('smartctl_device_warning'),
  ])
  const info = diskWays(other ? rows.filter((r) => r.metric.cmd_host === other.host) : rows)
  if (info.length === 0) throw new Error('smartctl_exporter: no smartctl_device in Prometheus')
  // role: a disk_role label (set by hand in prometheus.yml) wins; otherwise from the Proxmox storage layout by serial;
  // disks behind a hardware RAID controller (smartctl device megaraid/cciss/areca…) are not visible to Proxmox — "system"
  const layout = other ? other.layout : get<StorageLayout | null>('normal.storageLayout')?.data
  const roles = layout ? diskRoles(layout) : new Map<string, string>()
  const roleOf = (m: Record<string, string>) => m.disk_role || roles.get(m.serial_number ?? '')
    || (!m.raid && /megaraid|cciss|areca|aacraid|3ware/.test(m.device ?? '') ? 'system' : '')
  const m = {
    status: byDevice(status), temp: byDevice(temp), poh: byDevice(poh), wear: byDevice(wear), wearRaw: byDevice(wearRaw),
    realloc: byDevice(realloc), pending: byDevice(pending), uncorr: byDevice(uncorr), crc: byDevice(crc),
    cap: byDevice(cap), exit: byDevice(exit), cycles: byDevice(cycles), rpm: byDevice(rpm), used: byDevice(used), media: byDevice(media), warn: byDevice(warn),
  }
  const disks: SmartDisk[] = info.map((ways) => {
    // the best way tells what the disk is; a figure it does not have is taken from the next one that has it
    const r = ways[0], keys = ways.map((w) => diskKey(w.metric))
    const of = (from: Map<string, number>) => { for (const k of keys) { const v = from.get(k); if (v !== undefined) return v } return undefined }
    const told = (label: string) => ways.map((w) => w.metric[label]).find(Boolean)
    // a disk the system sees itself is not behind a RAID controller, whatever the server's own controller calls its HBA
    const raid = BEHIND_RAID.test(r.metric.device ?? '') ? told('raid') : undefined
    const bay = Number(told('bay') ?? NaN)
    const poSec = of(m.poh)
    const nvme = r.metric.protocol === 'NVMe', used = nvme ? of(m.used) : undefined
    const spinning = (of(m.rpm) ?? 0) > 0
    const lc = spinning ? of(m.cycles) ?? null : null
    const rated = lc === null ? null : /3\.5/.test(r.metric.form_factor ?? '') ? 300_000 : 600_000
    return {
      device: r.metric.device,
      host: hostOf(r.metric),
      role: roleOf(r.metric),
      ...(raid ? { raid } : {}), ...(Number.isInteger(bay) ? { bay } : {}), ...(of(m.status) === undefined ? { unknown: true } : {}),
      model: r.metric.model_name ?? '?',
      serial: r.metric.serial_number ?? '',
      protocol: [r.metric.protocol, r.metric.sata_version].filter(Boolean).join(' · '),
      smartOk: (of(m.status) ?? 1) === 1,
      ...(of(m.warn) === 1 ? { warn: true } : {}),
      tempC: of(m.temp) ?? null,
      powerOnHours: poSec !== undefined ? Math.round(poSec / 3600) : null,
      wearLeftPct: wearLeft(of(m.wear), of(m.wearRaw)) ?? (used === undefined ? null : Math.max(0, 100 - used)),
      loadCycles: lc,
      loadCyclesRated: rated,
      hddLifePct: lc !== null && rated ? Math.max(0, Math.round(100 - (lc / rated) * 100)) : null,
      reallocated: of(m.realloc) ?? null,
      pending: of(m.pending) ?? null,
      uncorrectable: of(m.uncorr) ?? (nvme ? of(m.media) : undefined) ?? null,
      crc: of(m.crc) ?? null,
      capacityBytes: of(m.cap) ?? null,
      exitStatus: of(m.exit) ?? null,
    }
  }).sort((a, b) => a.role.localeCompare(b.role) || a.model.localeCompare(b.model))

  const sum = (k: 'uncorrectable' | 'reallocated' | 'crc') => disks.reduce((s, x) => s + (x[k] ?? 0), 0)
  const wears = disks.map((x) => x.wearLeftPct).filter((x): x is number => x !== null)
  return {
    disks,
    summary: {
      total: disks.length,
      failed: disks.filter((x) => !x.smartOk).length,
      minWearLeftPct: wears.length ? Math.min(...wears) : null,
      uncorrectable: sum('uncorrectable'),
      reallocated: sum('reallocated'),
      crc: sum('crc'),
    },
  }
}

// ── Blackbox probes ──────────────────────────────────────────────────────

export interface Probe {
  job: string            // blackbox-icmp / -tcp / -external-https / -internal-https / -agg-health
  target: string
  ok: boolean
  durationSec: number | null
  httpStatus: number | null
  sslDaysLeft: number | null
  avail24h: number | null  // 0..1
  sinceSec?: number | null // how long it has been asked, when that is less than the 24 hours
}

export interface ProbesSnapshot {
  probes: Probe[]
  summary: { ok: number; total: number; minSslDaysLeft: number | null; avail24h: number | null }
}

const PJ = 'job=~"blackbox-.*",job!="blackbox-exporter"'

function byTarget(rows: PromInstantResult[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    const v = num(r.value[1])
    if (v !== null) m.set(`${r.metric.job}|${r.metric.instance}`, v)
  }
  return m
}

export async function collectProbes(): Promise<ProbesSnapshot> {
  const [succ, dur, http, ssl, avail] = await Promise.all([
    query(`probe_success{${PJ}}`),
    query(`probe_duration_seconds{${PJ}}`),
    query(`probe_http_status_code{${PJ}}`),
    query(`(probe_ssl_earliest_cert_expiry{${PJ}} - time()) / 86400`),
    query(`avg_over_time(probe_success{${PJ}}[24h])`),
  ])
  const d = byTarget(dur), h = byTarget(http), s = byTarget(ssl), a = byTarget(avail)
  const probes: Probe[] = succ.map((r) => {
    const k = `${r.metric.job}|${r.metric.instance}`
    const code = h.get(k)
    return {
      job: r.metric.job,
      target: r.metric.instance,
      ok: r.value[1] === '1',
      durationSec: d.get(k) ?? null,
      httpStatus: code !== undefined && code > 0 ? code : null,
      sslDaysLeft: s.has(k) ? Math.floor(s.get(k)!) : null,
      avail24h: a.get(k) ?? null,
    }
  }).sort((x, y) => x.job.localeCompare(y.job) || x.target.localeCompare(y.target))
  const ssls = probes.map((p) => p.sslDaysLeft).filter((x): x is number => x !== null)
  const avs = probes.map((p) => p.avail24h).filter((x): x is number => x !== null)
  return {
    probes,
    summary: {
      ok: probes.filter((p) => p.ok).length,
      total: probes.length,
      minSslDaysLeft: ssls.length ? Math.min(...ssls) : null,
      avail24h: avs.length ? avs.reduce((x, y) => x + y, 0) / avs.length : null,
    },
  }
}

// ── Gateway ──────────────────────────────────────────────────────────
// "External" = not private addresses (our blackbox probes and the LAN). ip = CF-Connecting-IP.

const EXT = '| ip !~ "192\\\\.168\\\\..*|<no value>|"'

export interface GatewayClient { ip: string; country: string; org: string; requests: number }
export interface GatewaySnapshot {
  nginx: { up: boolean; reqPerSec: number; activeConnections: number }
  fail2ban: { up: boolean; jails: number; bannedNow: number; failedNow: number; events24h: number }
  conntrackRatio: number | null
  last24h: {
    requests: number
    errors4xx: number
    errors5xx: number
    externalClients: number
    byVhost: { vhost: string; requests: number }[]
    topClients: GatewayClient[]
    topCountries: { country: string; requests: number }[]
    topErrorPaths: { vhost: string; path: string; status: string; count: number }[]
    firewallDrops: { event: string; count: number }[]
  }
}

async function lokiSum(logql: string): Promise<number> {
  const rows = await lokiQuery(logql)
  return num(rows[0]?.value[1]) ?? 0
}

export async function collectGateway(): Promise<GatewaySnapshot> {
  const [nginxUp, reqps, conns, f2bUp, jails, banned, failed, ct,
    requests, e4, e5, clientsCount, vhosts, clients, countries, errPaths, fw, f2bEv] = await Promise.all([
    scalar('nginx_up'),
    scalar('sum(rate(nginx_http_requests_total[5m]))'),
    scalar('nginx_connections_active'),
    scalar('f2b_up'),
    scalar('f2b_jail_count'),
    scalar('sum(f2b_jail_banned_current)'),
    scalar('sum(f2b_jail_failed_current)'),
    query(`node_nf_conntrack_entries{instance="${gatewayInstance()}"} / node_nf_conntrack_entries_limit{instance="${gatewayInstance()}"}`),
    lokiSum('sum(count_over_time({job="gw_nginx"}[24h]))'),
    lokiSum('sum(count_over_time({job="gw_nginx", status_class="4xx"}[24h]))'),
    lokiSum('sum(count_over_time({job="gw_nginx", status_class="5xx"}[24h]))'),
    lokiSum(`count(sum by (ip) (count_over_time({job="gw_nginx"} ${EXT} [24h])))`),
    lokiQuery('sum by (vhost) (count_over_time({job="gw_nginx"}[24h]))'),
    lokiQuery(`topk(8, sum by (ip, country, org) (count_over_time({job="gw_nginx"} ${EXT} [24h])))`),
    lokiQuery(`topk(8, sum by (country) (count_over_time({job="gw_nginx"} ${EXT} [24h])))`),
    lokiQuery(`topk(6, sum by (vhost, path, status) (count_over_time({job="gw_nginx", status_class=~"4xx|5xx"} ${EXT} [24h])))`),
    lokiQuery('sum by (event) (count_over_time({job="gw_firewall"}[24h]))'),
    lokiSum('sum(count_over_time({job="gw_fail2ban"}[24h]))'),
  ])
  const v = (r: PromInstantResult) => num(r.value[1]) ?? 0
  const desc = <T extends { requests?: number; count?: number }>(a: T[]) =>
    a.sort((x, y) => (y.requests ?? y.count ?? 0) - (x.requests ?? x.count ?? 0))
  return {
    nginx: { up: nginxUp === 1, reqPerSec: reqps, activeConnections: conns },
    fail2ban: { up: f2bUp === 1, jails, bannedNow: banned, failedNow: failed, events24h: f2bEv },
    conntrackRatio: num(ct[0]?.value[1]),
    last24h: {
      requests,
      errors4xx: e4,
      errors5xx: e5,
      externalClients: clientsCount,
      byVhost: desc(vhosts.map((r) => ({ vhost: r.metric.vhost ?? '?', requests: v(r) }))),
      topClients: desc(clients.map((r) => ({
        ip: r.metric.ip ?? '?', country: r.metric.country ?? '', org: r.metric.org ?? '', requests: v(r),
      }))),
      topCountries: desc(countries.map((r) => ({ country: r.metric.country ?? '??', requests: v(r) }))),
      topErrorPaths: desc(errPaths.map((r) => ({
        vhost: r.metric.vhost ?? '', path: r.metric.path ?? '', status: r.metric.status ?? '', count: v(r),
      }))),
      firewallDrops: desc(fw.map((r) => ({ event: r.metric.event ?? '?', count: v(r) }))),
    },
  }
}
