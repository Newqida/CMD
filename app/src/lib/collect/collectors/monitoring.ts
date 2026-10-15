// Коллекторы под новые карточки Dashboard (этап 2, 2026-10-05) — те же данные,
// что дашборды Grafana «SMART», «Доступность», «Шлюз шлюз»:
//   normal.smart   — smartctl_exporter (хост :9633), метка disk_role из prometheus.yml
//   normal.probes  — blackbox_exporter (Prometheus), пробы job=~"blackbox-.*"
//   slow.gateway   — шлюз: nginx/fail2ban/conntrack (Prometheus) + логи за 24 ч (Loki)

import { gatewayInstance } from '@/lib/inventory'
import { query, scalar, lokiQuery, type PromInstantResult } from '../prom'

const num = (v: string | undefined): number | null => {
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function byDevice(rows: PromInstantResult[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const r of rows) {
    const v = num(r.value[1])
    if (r.metric.device && v !== null) m.set(r.metric.device, v)
  }
  return m
}

// ── SMART ────────────────────────────────────────────────────────────────

export interface SmartDisk {
  device: string
  role: string
  model: string
  serial: string
  smartOk: boolean
  tempC: number | null
  powerOnHours: number | null
  wearLeftPct: number | null      // нормированный ресурс SSD, 100 = новый (null — нет атрибута / HDD)
  reallocated: number | null
  pending: number | null
  uncorrectable: number | null
  crc: number | null
  capacityBytes: number | null
  protocol: string                // ATA / SCSI / NVMe (+ версия SATA, если есть)
  exitStatus: number | null       // битовая маска smartctl: 64 — записи в журнале ошибок диска
}

export interface SmartSnapshot {
  disks: SmartDisk[]
  summary: { total: number; failed: number; minWearLeftPct: number | null; uncorrectable: number; reallocated: number; crc: number }
}

const ATTR = (names: string, vtype = 'raw') =>
  `max by (device) (smartctl_device_attribute{attribute_name=~"${names}",attribute_value_type="${vtype}"})`

export async function collectSmart(): Promise<SmartSnapshot> {
  const [info, status, temp, poh, wear, realloc, pending, uncorr, crc, cap, exit] = await Promise.all([
    query('smartctl_device{disk_role!=""}'),
    query('smartctl_device_smart_status'),
    query('smartctl_device_temperature{temperature_type="current"}'),
    query('smartctl_device_power_on_seconds'),
    // Ресурс SSD (нормированное value, 100 = новый). Имя атрибута у производителей разное, а у части дисков
    // smartctl его не знает («Unknown_SSD_Attribute»), поэтому берём и по номеру: 231 SSD Life Left, 177 Wear Leveling,
    // 202 Percent Lifetime Remaining, 169 Remaining Life. У жёстких дисков такого счётчика нет.
    query(`min by (device) (smartctl_device_attribute{attribute_value_type="value",attribute_name=~"SSD_Life_Left|Wear_Leveling_Count|Percent_Lifetime_Remain|Remaining_Lifetime_Perc|Media_Wearout_Indicator"} or smartctl_device_attribute{attribute_value_type="value",attribute_id=~"231|177|202|169"})`),
    query(ATTR('Reallocated_Sector_Ct')),
    query(ATTR('Current_Pending_Sector')),
    query(ATTR('Reported_Uncorrect|Uncorrectable_Error_Cnt|Offline_Uncorrectable')),
    query(ATTR('UDMA_CRC_Error_Count|CRC_Error_Count')),
    query('smartctl_device_capacity_bytes'),
    query('smartctl_device_smartctl_exit_status'),
  ])
  if (info.length === 0) throw new Error('smartctl_exporter: нет smartctl_device с disk_role в Prometheus')
  const m = {
    status: byDevice(status), temp: byDevice(temp), poh: byDevice(poh), wear: byDevice(wear),
    realloc: byDevice(realloc), pending: byDevice(pending), uncorr: byDevice(uncorr), crc: byDevice(crc),
    cap: byDevice(cap), exit: byDevice(exit),
  }
  const disks: SmartDisk[] = info.map((r) => {
    const d = r.metric.device
    const poSec = m.poh.get(d)
    return {
      device: d,
      role: r.metric.disk_role ?? '',
      model: r.metric.model_name ?? '?',
      serial: r.metric.serial_number ?? '',
      protocol: [r.metric.protocol, r.metric.sata_version].filter(Boolean).join(' · '),
      smartOk: (m.status.get(d) ?? 1) === 1,
      tempC: m.temp.get(d) ?? null,
      powerOnHours: poSec !== undefined ? Math.round(poSec / 3600) : null,
      wearLeftPct: m.wear.get(d) ?? null,
      reallocated: m.realloc.get(d) ?? null,
      pending: m.pending.get(d) ?? null,
      uncorrectable: m.uncorr.get(d) ?? null,
      crc: m.crc.get(d) ?? null,
      capacityBytes: m.cap.get(d) ?? null,
      exitStatus: m.exit.get(d) ?? null,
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

// ── Шлюз шлюз ──────────────────────────────────────────────────────────
// «Внешние» = без 192.168.* (наши blackbox-пробы и LAN). ip = CF-Connecting-IP.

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
