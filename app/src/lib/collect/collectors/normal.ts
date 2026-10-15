// Порт из aggregator (collectors/normal.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import axios from 'axios';
import { listGuests, listStorages, hasCredentials as hasProxmox, type ProxmoxGuest, type ProxmoxStorage } from '../clients/proxmox';
import { query, queryRange } from '../prom';
import { loadInventory, hostInstance, poolSelector, prometheusAuth } from '@/lib/inventory';
import { getNodeStatus, hasCredentials as hasProxmoxAlt } from '../clients/proxmox';
import {
  getActiveAlerts,
  getRules,
  getSilences,
  type AmAlert,
  type PromRuleGroup,
  type AmSilence,
} from '../clients/alertmanager';

const ALERTMANAGER_URL = process.env.ALERTMANAGER_URL ?? loadInventory().alertmanager.url;

export async function collectGuests(): Promise<ProxmoxGuest[]> {
  if (!hasProxmox()) return [];
  return await listGuests();
}

// Proxmox storages — usage + type + total/used/avail. Обновляется в normal
// tier (30s), для Storages виджета на Overview странице.
export async function collectStorages(): Promise<ProxmoxStorage[]> {
  return await listStorages();
}

// ── IPMI: раньше ipmitool lanplus в iDRAC 6 (UDP 623, пул из 6 сессий), теперь —
// Prometheus ipmi_exporter на хосте (локальный BMC /dev/ipmi0, job="ipmi").
// Shape не меняется: TemperatureCard / FansCard / PowerCard работают как раньше.
// Управление вентиляторами (/api/hardware/fan-speed) по-прежнему прямой IPMI — это запись.
export interface TemperatureReading { name: string; celsius: number; status: string }
export interface FanReading { name: string; rpm: number; status: string }
export interface PowerReading {
  watts: number;
  psu: { name: string; amps: number; volts: number }[];
  status: string;
}

// ipmi_*_state: 0 nominal, 1 warning, 2 critical → строковый status как в ipmitool sdr.
function sensorStatus(state: string | undefined): string {
  return state === undefined || state === '0' ? 'ok' : state === '1' ? 'nc' : 'cr';
}

async function ipmiSensors(valueMetric: string, stateMetric: string) {
  const [vals, states] = await Promise.all([
    query(`${valueMetric}{job="ipmi"}`),
    query(`${stateMetric}{job="ipmi"}`),
  ]);
  const st = new Map(states.map((r) => [r.metric.id, r.value[1]]));
  return vals
    .map((r) => ({ name: r.metric.name ?? '?', id: r.metric.id ?? '', v: Number(r.value[1]), status: sensorStatus(st.get(r.metric.id)) }))
    .filter((r) => Number.isFinite(r.v))
    .sort((x, y) => Number(x.id) - Number(y.id));
}

export interface ThermalSnapshot {
  temperatures: TemperatureReading[];
  fans: FanReading[];
}

export async function collectThermal(): Promise<ThermalSnapshot> {
  const [temps, fans] = await Promise.all([
    ipmiSensors('ipmi_temperature_celsius', 'ipmi_temperature_state'),
    ipmiSensors('ipmi_fan_speed_rpm', 'ipmi_fan_speed_state'),
  ]);
  if (temps.length === 0 && fans.length === 0) throw new Error('ipmi_exporter: нет данных в Prometheus (job="ipmi")');
  return {
    temperatures: temps.map((t) => ({ name: t.name, celsius: t.v, status: t.status })),
    fans: fans.map((f) => ({ name: f.name, rpm: f.v, status: f.status })),
  };
}

async function readPower(): Promise<PowerReading> {
  const [w, amps, volts] = await Promise.all([
    query('ipmi_power_watts{job="ipmi",name="System Level"}'),
    ipmiSensors('ipmi_current_amperes', 'ipmi_current_state'),
    ipmiSensors('ipmi_voltage_volts', 'ipmi_voltage_state'),
  ]);
  const watts = Number(w[0]?.value[1]);
  if (!Number.isFinite(watts)) throw new Error('ipmi_exporter: нет ipmi_power_watts (System Level)');
  // BMC сервер: ток id 116/117, напряжение 118/119 — по порядку БП 1 / БП 2.
  const psu = amps.map((a, i) => ({ name: `PSU${i + 1}`, amps: a.v, volts: volts[i]?.v ?? 0 }));
  return { watts, psu, status: 'ok' };
}

// Тарифы электричества по умолчанию (можно override через env):
// - EU средний retail ~0.30 EUR/kWh
// - PL G12 средний retail ~0.85 PLN/kWh
const PRICE_EUR_KWH = Number(process.env.ELECTRICITY_PRICE_EUR_PER_KWH ?? 0.30);
const PRICE_PLN_KWH = Number(process.env.ELECTRICITY_PRICE_PLN_PER_KWH ?? 0.85);

export interface PowerSnapshot extends PowerReading {
  configured: boolean;
  costPerHour: { EUR: number; PLN: number };
  costPerDay: { EUR: number; PLN: number };
  costPerMonth: { EUR: number; PLN: number };
  costPerYear: { EUR: number; PLN: number };
  price: { EUR_kWh: number; PLN_kWh: number };
  error: string | null;
}

export async function collectPower(): Promise<PowerSnapshot> {
  try {
    const p = await readPower();
    const kW = p.watts / 1000;
    const eurH = kW * PRICE_EUR_KWH;
    const plnH = kW * PRICE_PLN_KWH;
    return {
      configured: true,
      ...p,
      costPerHour:  { EUR: +eurH.toFixed(4),          PLN: +plnH.toFixed(4) },
      costPerDay:   { EUR: +(eurH * 24).toFixed(2),   PLN: +(plnH * 24).toFixed(2) },
      costPerMonth: { EUR: +(eurH * 24 * 30).toFixed(2), PLN: +(plnH * 24 * 30).toFixed(2) },
      costPerYear:  { EUR: +(eurH * 24 * 365).toFixed(2), PLN: +(plnH * 24 * 365).toFixed(2) },
      price: { EUR_kWh: PRICE_EUR_KWH, PLN_kWh: PRICE_PLN_KWH },
      error: null,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      configured: true,
      watts: 0, psu: [], status: 'error',
      costPerHour: { EUR: 0, PLN: 0 },
      costPerDay: { EUR: 0, PLN: 0 },
      costPerMonth: { EUR: 0, PLN: 0 },
      costPerYear: { EUR: 0, PLN: 0 },
      price: { EUR_kWh: PRICE_EUR_KWH, PLN_kWh: PRICE_PLN_KWH },
      error: msg,
    };
  }
}

export interface ZfsPoolSample {
  pool: string;
  usedBytes: number;
  totalBytes: number;
  usedRatio: number;
}

export async function collectZfs(): Promise<ZfsPoolSample[]> {
  const [sizeRows, usageRows] = await Promise.all([
    query('pve_disk_size_bytes{id=~"storage/.+"}'),
    query('pve_disk_usage_bytes{id=~"storage/.+"}'),
  ]);
  const byPool = new Map<string, { used: number; total: number }>();
  for (const r of sizeRows) {
    const id = r.metric.id ?? '';
    const pool = id.replace(/^storage\//, '') || '?';
    const cur = byPool.get(pool) ?? { used: 0, total: 0 };
    cur.total = Number(r.value[1]) || 0;
    byPool.set(pool, cur);
  }
  for (const r of usageRows) {
    const id = r.metric.id ?? '';
    const pool = id.replace(/^storage\//, '') || '?';
    const cur = byPool.get(pool) ?? { used: 0, total: 0 };
    cur.used = Number(r.value[1]) || 0;
    byPool.set(pool, cur);
  }
  return Array.from(byPool.entries())
    .filter(([p]) => p !== '?' && byPool.get(p)!.total > 0)
    .map(([pool, v]) => ({
      pool,
      usedBytes: v.used,
      totalBytes: v.total,
      usedRatio: v.total > 0 ? v.used / v.total : 0,
    }));
}

export interface AlertSummary {
  fingerprint: string;
  labels: Record<string, string>;
  state: string;
  startsAt: string;
}

// ARC / L2ARC / pool aggregate — full shape для ZFSMonitorRow.
const HOST_OF = () => hostInstance();

export interface ZfsMonitorSnapshot {
  arc: {
    size: number;
    cMax: number;
    metadataSize: number;
    dataSize: number;
    hitRate5m: number;
    hitRateLife: number;
  };
  l2arc: {
    size: number;
    asize: number;
    hitRate5m: number;
    hitRateLife: number;
    readBytesRate: number;
    writeBytesRate: number;
  };
  pool: {
    state: number;
    readBytesRate: number;
    writeBytesRate: number;
    readIOPS: number;
    writeIOPS: number;
  };
}

async function scalar(promql: string): Promise<number> {
  const rows = await query(promql);
  if (rows.length === 0) return 0;
  const v = Number(rows[0].value[1]);
  return Number.isFinite(v) ? v : 0;
}

// node_zfs_zpool_state — по серии на каждое состояние (online/degraded/…), активное = 1.
// UI (ZFSMonitorRow POOL_STATE) ждёт код: 0 ONLINE, 1 DEGRADED, 2 FAULTED, 3 OFFLINE,
// 4 REMOVED, 5 UNAVAIL, 6 SUSPENDED. Раньше брался value первой серии (degraded=0 →
// «ONLINE» случайно, FAULTED-пул тоже показался бы ONLINE) — исправлено 2026-10-05.
const POOL_STATE_CODE: Record<string, number> = {
  online: 0, degraded: 1, faulted: 2, offline: 3, removed: 4, unavail: 5, suspended: 6,
};

async function poolStateCode(): Promise<number> {
  const rows = await query(`node_zfs_zpool_state{instance="${HOST_OF()}",${poolSelector()}} == 1`);
  const state = rows[0]?.metric.state;
  if (!state) throw new Error('node_zfs_zpool_state: нет активного состояния пула');
  return POOL_STATE_CODE[state] ?? 5;
}

export async function collectZfsMonitor(): Promise<ZfsMonitorSnapshot> {
  const [
    arcSize, arcCMax, arcMeta, arcData, arcHit5m, arcHitLife,
    l2Size, l2Asize, l2Hit5m, l2HitLife, l2Read, l2Write,
    poolState, poolRead, poolWrite, poolRIOPS, poolWIOPS,
  ] = await Promise.all([
    scalar(`node_zfs_arc_size{instance="${HOST_OF()}"}`),
    scalar(`node_zfs_arc_c_max{instance="${HOST_OF()}"}`),
    scalar(`node_zfs_arc_metadata_size{instance="${HOST_OF()}"}`),
    scalar(`node_zfs_arc_data_size{instance="${HOST_OF()}"}`),
    scalar(`(rate(node_zfs_arc_hits{instance="${HOST_OF()}"}[5m]) / (rate(node_zfs_arc_hits{instance="${HOST_OF()}"}[5m]) + rate(node_zfs_arc_misses{instance="${HOST_OF()}"}[5m])) * 100) or on() vector(100)`),
    scalar(`node_zfs_arc_hits / (node_zfs_arc_hits + node_zfs_arc_misses) * 100`),
    scalar(`node_zfs_arc_l2_size{instance="${HOST_OF()}"}`),
    scalar(`node_zfs_arc_l2_asize{instance="${HOST_OF()}"}`),
    scalar(`(rate(node_zfs_arc_l2_hits{instance="${HOST_OF()}"}[5m]) / (rate(node_zfs_arc_l2_hits{instance="${HOST_OF()}"}[5m]) + rate(node_zfs_arc_l2_misses{instance="${HOST_OF()}"}[5m])) * 100) or on() vector(0)`),
    scalar(`node_zfs_arc_l2_hits / (node_zfs_arc_l2_hits + node_zfs_arc_l2_misses) * 100`),
    scalar(`rate(node_zfs_arc_l2_read_bytes{instance="${HOST_OF()}"}[5m])`),
    scalar(`rate(node_zfs_arc_l2_write_bytes{instance="${HOST_OF()}"}[5m])`),
    poolStateCode(),
    scalar(`sum(rate(node_zfs_zpool_dataset_nread{${poolSelector()}}[5m]))`),
    scalar(`sum(rate(node_zfs_zpool_dataset_nwritten{${poolSelector()}}[5m]))`),
    scalar(`sum(rate(node_zfs_zpool_dataset_reads{${poolSelector()}}[5m]))`),
    scalar(`sum(rate(node_zfs_zpool_dataset_writes{${poolSelector()}}[5m]))`),
  ]);
  return {
    arc: { size: arcSize, cMax: arcCMax, metadataSize: arcMeta, dataSize: arcData, hitRate5m: arcHit5m, hitRateLife: arcHitLife },
    l2arc: { size: l2Size, asize: l2Asize, hitRate5m: l2Hit5m, hitRateLife: l2HitLife, readBytesRate: l2Read, writeBytesRate: l2Write },
    pool: { state: poolState, readBytesRate: poolRead, writeBytesRate: poolWrite, readIOPS: poolRIOPS, writeIOPS: poolWIOPS },
  };
}

// Prometheus /api/v1/targets — полный snapshot + summary counts.
// Совместим с legacy /api/prometheus/targets shape для minimum-diff migration.
export interface Target {
  instance: string;
  job: string;
  up: 0 | 1;
  expected?: boolean;
}

export interface TargetsSnapshot {
  total: number;
  up: number;
  down: number;
  downCount: number;
  unexpectedDownCount: number;
  expectedDownCount: number;
  // Alias для NetworkView compat.
  downUnexpected: number;
  targets: Target[];
  down_targets: Target[];
  unexpectedDown: Target[];
  expectedDown: Target[];
}

interface PromTarget {
  labels: Record<string, string>;
  health: 'up' | 'down' | 'unknown';
}

// Instances которых Prometheus scrape'ит, но CT/VM намеренно stopped.
const expectedDownSet = () => new Set(loadInventory().expectedDown);

export async function collectTargets(): Promise<TargetsSnapshot> {
  const res = await axios.get(`${process.env.PROMETHEUS_URL || loadInventory().prometheus.url}/api/v1/targets`, { timeout: 5000, auth: prometheusAuth() });
  const active = (res.data?.data?.activeTargets ?? []) as PromTarget[];

  const targets: Target[] = active.map((t) => {
    const instance = t.labels.instance ?? '?';
    const expected = expectedDownSet().has(instance);
    return {
      instance,
      job: t.labels.job ?? '?',
      up: (t.health === 'up' ? 1 : 0) as 0 | 1,
      expected,
    };
  });
  const up = targets.filter((t) => t.up === 1).length;
  const downTargets = targets.filter((t) => t.up === 0);
  const unexpectedDown = downTargets.filter((t) => !t.expected);
  const expectedDown = downTargets.filter((t) => t.expected);
  return {
    total: targets.length,
    up,
    down: downTargets.length,
    downCount: downTargets.length,
    unexpectedDownCount: unexpectedDown.length,
    expectedDownCount: expectedDown.length,
    downUnexpected: unexpectedDown.length,
    targets,
    down_targets: downTargets,
    unexpectedDown,
    expectedDown,
  };
}

// CPU% per-instance + 7d-ago для trend (CpuDonutCard). Отдельно от fast.cpu
// потому что 7d offset — тяжёлый query, нет смысла тикать 10s.
export interface InstanceCpu {
  instance: string;
  cpu: number;
  cpuWeekAgo: number;
}

export async function collectCpuInstances(): Promise<{ items: InstanceCpu[]; error: string | null }> {
  try {
    const cpuNow = '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100)';
    const cpuWeek = '100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m] offset 7d)) * 100)';
    const [nowRows, weekRows] = await Promise.all([
      query(cpuNow),
      query(cpuWeek),
    ]);
    const weekMap = new Map<string, number>();
    for (const r of weekRows) {
      weekMap.set(r.metric.instance ?? '?', Number(r.value[1]) || 0);
    }
    const items = nowRows
      .map((r) => ({
        instance: r.metric.instance ?? '?',
        cpu: Math.round((Number(r.value[1]) || 0) * 10) / 10,
        cpuWeekAgo: Math.round((weekMap.get(r.metric.instance ?? '') ?? 0) * 10) / 10,
      }))
      .sort((a, b) => b.cpu - a.cpu);
    return { items, error: null };
  } catch (err) {
    return { items: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// Backups list — vzdump (Proxmox storage) + pg-dumps (bind mount /backups).
export interface UnifiedBackup {
  kind: 'vzdump' | 'pg-dump';
  name: string;
  volid?: string;
  vmid?: number;
  format?: string;
  size: number;
  ctime: number;
  protected?: boolean;
}

const PG_BACKUP_DIR = process.env.PG_BACKUP_DIR ?? '/backups';

interface ProxmoxContent {
  volid: string;
  vmid?: number;
  format?: string;
  size: number;
  ctime: number;
  protected?: number;
}

async function listVzdumps(): Promise<UnifiedBackup[]> {
  if (!hasProxmox()) return [];
  try {
    const axios = (await import('axios')).default;
    const https = await import('node:https');
    const res = await axios.get(
      `https://${process.env.PROXMOX_HOST ?? '<ip>'}:${process.env.PROXMOX_PORT ?? 8006}/api2/json/nodes/${process.env.PROXMOX_NODE ?? 'pve'}/storage/Backups/content?content=backup`,
      {
        timeout: 8000,
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        headers: { Authorization: `PVEAPIToken=${process.env.PROXMOX_TOKEN_ID}=${process.env.PROXMOX_TOKEN_SECRET}` },
      },
    );
    const items = (res.data?.data ?? []) as ProxmoxContent[];
    return items.map((v) => ({
      kind: 'vzdump' as const,
      name: v.volid.split('/').pop() ?? v.volid,
      volid: v.volid,
      vmid: v.vmid,
      format: v.format,
      size: v.size,
      ctime: v.ctime,
      protected: v.protected === 1,
    }));
  } catch {
    return [];
  }
}

async function listPgDumps(): Promise<UnifiedBackup[]> {
  const { readdir, stat } = await import('node:fs/promises');
  const { join } = await import('node:path');
  try {
    const files = await readdir(PG_BACKUP_DIR);
    const sqlGz = files.filter((f) => f.endsWith('.sql.gz'));
    const out: UnifiedBackup[] = [];
    for (const f of sqlGz) {
      const st = await stat(join(PG_BACKUP_DIR, f));
      out.push({
        kind: 'pg-dump',
        name: f,
        size: st.size,
        ctime: Math.floor(st.mtimeMs / 1000),
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function collectBackups(): Promise<UnifiedBackup[]> {
  const [vz, pg] = await Promise.all([listVzdumps(), listPgDumps()]);
  return [...vz, ...pg].sort((a, b) => b.ctime - a.ctime);
}

// Host status (Proxmox node status API) — для NodeCard.
export async function collectHostStatus(): Promise<Awaited<ReturnType<typeof getNodeStatus>> | null> {
  if (!hasProxmoxAlt()) return null;
  try {
    return await getNodeStatus();
  } catch {
    return null;
  }
}

// Host WAN rx/tx: 1h range + instant для NodeCard sparkline.
export interface PromSample { ts: number; value: number }
export interface NetIoSnapshot {
  rx: PromSample[];
  tx: PromSample[];
  rxNow: number;
  txNow: number;
}

export async function collectNetIo(): Promise<NetIoSnapshot> {
  const HOST_LABEL = hostInstance();
  const uplinkNic = loadInventory().rack.find((r) => r.metrics?.nics?.length)?.metrics?.nics?.[0] ?? 'eth0';
  const rxQ = `sum(rate(node_network_receive_bytes_total{instance="${HOST_LABEL}",device="${uplinkNic}"}[5m]))`;
  const txQ = `sum(rate(node_network_transmit_bytes_total{instance="${HOST_LABEL}",device="${uplinkNic}"}[5m]))`;
  const end = Math.floor(Date.now() / 1000);
  const start = end - 3600;
  const [rxRange, txRange, rxNowRows, txNowRows] = await Promise.all([
    queryRange(rxQ, start, end, 60),
    queryRange(txQ, start, end, 60),
    query(rxQ),
    query(txQ),
  ]);
  const toSamples = (rows: Awaited<ReturnType<typeof queryRange>>): PromSample[] =>
    rows[0]?.values?.map(([ts, v]) => ({ ts, value: Number(v) || 0 })) ?? [];
  return {
    rx: toSamples(rxRange),
    tx: toSamples(txRange),
    rxNow: Number(rxNowRows[0]?.value[1]) || 0,
    txNow: Number(txNowRows[0]?.value[1]) || 0,
  };
}

export async function collectAlerts(): Promise<AlertSummary[]> {
  const res = await axios.get(`${ALERTMANAGER_URL}/api/v2/alerts`, { timeout: 5000 });
  return (res.data ?? []).map((a: Record<string, unknown>) => ({
    fingerprint: String(a.fingerprint ?? ''),
    labels: (a.labels ?? {}) as Record<string, string>,
    state: String((a.status as Record<string, unknown>)?.state ?? 'unknown'),
    startsAt: String(a.startsAt ?? ''),
  }));
}

// KPI сводка: CPU/Mem/Rootfs now + 7d ago + 24h history для верхней строки Dashboard.
export interface KpiHistoryPoint { ts: number; cpu: number; mem: number; rootfs: number }
export interface KpiPair { now: number; weekAgo: number }
export interface KpiData {
  cpu: KpiPair;
  memUsed: KpiPair;
  rootfs: KpiPair;
  history: KpiHistoryPoint[];
}

const KPI_CPU_NOW = `avg(100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])) * 100))`;
const KPI_CPU_WEEK = `avg(100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m] offset 7d)) * 100))`;
const KPI_MEM_NOW = `sum(node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes)`;
const KPI_MEM_WEEK = `sum(node_memory_MemTotal_bytes offset 7d - node_memory_MemAvailable_bytes offset 7d)`;
const KPI_ROOTFS_NOW = () => `node_filesystem_size_bytes{mountpoint="/",instance="${hostInstance()}"} - node_filesystem_avail_bytes{mountpoint="/",instance="${hostInstance()}"}`;
const KPI_ROOTFS_WEEK = () => `node_filesystem_size_bytes{mountpoint="/",instance="${hostInstance()}"} offset 7d - node_filesystem_avail_bytes{mountpoint="/",instance="${hostInstance()}"} offset 7d`;

async function scalarSafe(promql: string): Promise<number> {
  try {
    const rows = await query(promql);
    return Number(rows[0]?.value[1]) || 0;
  } catch {
    return 0;
  }
}

export async function collectKpi(): Promise<KpiData> {
  const end = Math.floor(Date.now() / 1000);
  const start = end - 24 * 60 * 60;
  const step = 15 * 60;
  const [
    cpuNow, cpuWeek, memNow, memWeek, rootNow, rootWeek,
    cpuRange, memRange, rootRange,
  ] = await Promise.all([
    scalarSafe(KPI_CPU_NOW),
    scalarSafe(KPI_CPU_WEEK),
    scalarSafe(KPI_MEM_NOW),
    scalarSafe(KPI_MEM_WEEK),
    scalarSafe(KPI_ROOTFS_NOW()),
    scalarSafe(KPI_ROOTFS_WEEK()),
    queryRange(KPI_CPU_NOW, start, end, step),
    queryRange(KPI_MEM_NOW, start, end, step),
    queryRange(KPI_ROOTFS_NOW(), start, end, step),
  ]);
  const byTs = new Map<number, KpiHistoryPoint>();
  const merge = (rows: Awaited<ReturnType<typeof queryRange>>, key: keyof KpiHistoryPoint) => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const cur = byTs.get(ts) ?? { ts, cpu: 0, mem: 0, rootfs: 0 };
      (cur[key] as number) = Number(v) || 0;
      byTs.set(ts, cur);
    }
  };
  merge(cpuRange, 'cpu');
  merge(memRange, 'mem');
  merge(rootRange, 'rootfs');
  const history = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
  return {
    cpu: { now: cpuNow, weekAgo: cpuWeek },
    memUsed: { now: memNow, weekAgo: memWeek },
    rootfs: { now: rootNow, weekAgo: rootWeek },
    history,
  };
}

// Полный AlertsResp — {alerts, groups, silences} — для AlertsView/AlertsSummaryPill.
export interface AlertsFull {
  alerts: AmAlert[];
  groups: PromRuleGroup[];
  silences: AmSilence[];
}

export async function collectAlertsFull(): Promise<AlertsFull> {
  const [alerts, groups, allSilences] = await Promise.all([
    getActiveAlerts(),
    getRules(),
    getSilences(),
  ]);
  const silences = allSilences.filter((s) => s.status.state !== 'expired');
  return { alerts, groups, silences };
}

// Свои плитки (site → customTiles): каждая — запрос PromQL, берём значение первого ряда. Ошибка одной не роняет остальные.
export interface CustomTileValue { title: string; unit: string; value: number | null; error: string | null; warn: number | null; bad: number | null; decimals: number | null }

export async function collectCustomTiles(): Promise<CustomTileValue[]> {
  const tiles = loadInventory().customTiles ?? []
  return Promise.all(tiles.map(async (t) => {
    const base = { title: t.title, unit: t.unit ?? '', warn: t.warn ?? null, bad: t.bad ?? null, decimals: t.decimals ?? null }
    try {
      const rows = await query(t.query)
      const v = rows.length ? Number(rows[0].value[1]) : NaN
      return { ...base, value: Number.isFinite(v) ? v : null, error: null }
    } catch (e) {
      return { ...base, value: null, error: (e instanceof Error ? e.message : String(e)).slice(0, 160) }
    }
  }))
}
