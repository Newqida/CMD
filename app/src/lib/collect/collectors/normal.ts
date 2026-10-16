// Normal-tier collectors (15 s): Proxmox API + Prometheus.
import axios from 'axios';
import { listGuests, listStorages, listTasks, getGuestRrd, type GuestRrdPoint, hasCredentials as hasProxmox, type ProxmoxGuest, type ProxmoxStorage, type ProxmoxTask } from '../clients/proxmox';
import { query, queryRange } from '../prom';
import { loadInventory, hostInstance, prometheusAuth, setNodeInstances } from '@/lib/inventory';
import { serverTargets } from '@/lib/servers';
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

// Last hour of every running CT/VM from the Proxmox RRD — sparklines and rates of the Dashboard table.
// One request per running machine; a machine whose RRD failed is just left out.
export async function collectGuestRrd(): Promise<Record<string, GuestRrdPoint[]>> {
  if (!hasProxmox()) return {};
  const running = (await listGuests()).filter((g) => g.status === 'running');
  const out: Record<string, GuestRrdPoint[]> = {};
  await Promise.all(running.map(async (g) => {
    try { out[g.vmid] = await getGuestRrd(g.type, g.vmid); } catch { /* skip this machine */ }
  }));
  return out;
}

// Proxmox task history for the Dashboard: console sessions (vnc/term/spice proxies) are noise and are dropped.
const NOISY_TASKS = new Set(['vncshell', 'vncproxy', 'termproxy', 'spiceproxy', 'spiceshell'])
export async function collectTasks(): Promise<ProxmoxTask[]> {
  if (!hasProxmox()) return [];
  return (await listTasks(60)).filter((t) => !NOISY_TASKS.has(t.type)).slice(0, 25);
}

// Proxmox storages — usage + type + total/used/avail. Updated in the normal
// tier, for the Storages widget.
export async function collectStorages(): Promise<ProxmoxStorage[]> {
  return await listStorages();
}

// ── IPMI: Prometheus ipmi_exporter on the host (local BMC /dev/ipmi0, job="ipmi").
// In-band access works even when the BMC network port is unplugged.
// The shape is what TemperatureCard / FansCard / PowerCard expect.
// Fan control (/api/hardware/fan-speed) is still direct IPMI — that is a write.
export interface TemperatureReading { name: string; celsius: number; status: string }
export interface FanReading { name: string; rpm: number; status: string }
export interface PowerReading {
  watts: number;
  psu: { name: string; amps: number; volts: number }[];
  status: string;
}

// ipmi_*_state: 0 nominal, 1 warning, 2 critical → a string status as in ipmitool sdr.
function sensorStatus(state: string | undefined): string {
  return state === undefined || state === '0' ? 'ok' : state === '1' ? 'nc' : 'cr';
}

async function ipmiSensors(sel: string, valueMetric: string, stateMetric: string) {
  const [vals, states] = await Promise.all([
    query(`${valueMetric}{${sel}}`),
    query(`${stateMetric}{${sel}}`),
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
  error: string | null;
}

// Every server of the site separately (lib/servers.ts) — the Dashboard switches between them.
export interface PerServer<T> { servers: Record<string, T> }

export async function collectThermal(): Promise<PerServer<ThermalSnapshot>> {
  const servers: Record<string, ThermalSnapshot> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    if (!srv.ipmi) { servers[srv.device] = { temperatures: [], fans: [], error: 'no ipmi_exporter rows of its own (set rack[].metrics.ipmiInstance)' }; return; }
    try {
      const [temps, fans] = await Promise.all([
        ipmiSensors(srv.ipmi, 'ipmi_temperature_celsius', 'ipmi_temperature_state'),
        ipmiSensors(srv.ipmi, 'ipmi_fan_speed_rpm', 'ipmi_fan_speed_state'),
      ]);
      servers[srv.device] = {
        temperatures: temps.map((t) => ({ name: t.name, celsius: t.v, status: t.status })),
        fans: fans.map((f) => ({ name: f.name, rpm: f.v, status: f.status })),
        error: temps.length === 0 && fans.length === 0 ? `ipmi_exporter: no data in Prometheus (${srv.ipmi})` : null,
      };
    } catch (e) {
      servers[srv.device] = { temperatures: [], fans: [], error: e instanceof Error ? e.message : String(e) };
    }
  }));
  return { servers };
}

async function readPower(sel: string): Promise<PowerReading> {
  const [w, amps, volts] = await Promise.all([
    query(`ipmi_power_watts{${sel},name="System Level"}`),
    ipmiSensors(sel, 'ipmi_current_amperes', 'ipmi_current_state'),
    ipmiSensors(sel, 'ipmi_voltage_volts', 'ipmi_voltage_state'),
  ]);
  const watts = Number(w[0]?.value[1]);
  if (!Number.isFinite(watts)) throw new Error('ipmi_exporter: no ipmi_power_watts (System Level)');
  // Server BMC: current sensors and voltage sensors in order PSU 1 / PSU 2.
  const psu = amps.map((a, i) => ({ name: `PSU${i + 1}`, amps: a.v, volts: volts[i]?.v ?? 0 }));
  return { watts, psu, status: 'ok' };
}

// Draw in watts + what is needed to estimate the cost on the page: the electricity price from the site description
// (site.json → electricity; empty — only kWh are shown) and the PSU rating from the server template (colour thresholds).
export interface PowerSnapshot extends PowerReading {
  price: number | null;
  currency: string;
  psuWatts: number;
  psuCount: number;
  error: string | null;
}

export async function collectPower(): Promise<PerServer<PowerSnapshot>> {
  const el = loadInventory().electricity;
  const price = el?.price && el.price > 0 ? el.price : null;
  const currency = el?.currency ?? '';
  const servers: Record<string, PowerSnapshot> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    const base = { price, currency, psuWatts: srv.psuWatts, psuCount: srv.psuCount };
    try {
      if (!srv.ipmi) throw new Error('no ipmi_exporter rows of its own (set rack[].metrics.ipmiInstance)');
      servers[srv.device] = { ...(await readPower(srv.ipmi)), ...base, error: null };
    } catch (err) {
      servers[srv.device] = { watts: 0, psu: [], status: 'error', ...base, error: err instanceof Error ? err.message : String(err) };
    }
  }));
  return { servers };
}

// The server list for the page (no secrets): the selector in the "Server" section and its options.
export async function collectServers() {
  return serverTargets().map(({ device, title, isHost, fanControl }) => ({ device, title, isHost, fanControl }));
}

export interface AlertSummary {
  fingerprint: string;
  labels: Record<string, string>;
  state: string;
  startsAt: string;
}

// Live I/O of every ZFS pool of the host (node_exporter zpool kstats): bytes and operations per second.
export interface PoolIo { readBps: number; writeBps: number; readIops: number; writeIops: number }
export async function collectPoolIo(): Promise<Record<string, PoolIo>> {
  const sel = `instance="${hostInstance()}"`;
  const [r, w, ri, wi] = await Promise.all([
    query(`sum by (zpool) (rate(node_zfs_zpool_dataset_nread{${sel}}[2m]))`),
    query(`sum by (zpool) (rate(node_zfs_zpool_dataset_nwritten{${sel}}[2m]))`),
    query(`sum by (zpool) (rate(node_zfs_zpool_dataset_reads{${sel}}[2m]))`),
    query(`sum by (zpool) (rate(node_zfs_zpool_dataset_writes{${sel}}[2m]))`),
  ]);
  const out: Record<string, PoolIo> = {};
  const put = (rows: typeof r, k: keyof PoolIo) => {
    for (const x of rows) {
      const pool = x.metric.zpool ?? '?';
      out[pool] ??= { readBps: 0, writeBps: 0, readIops: 0, writeIops: 0 };
      out[pool][k] = Number(x.value[1]) || 0;
    }
  };
  put(r, 'readBps'); put(w, 'writeBps'); put(ri, 'readIops'); put(wi, 'writeIops');
  return out;
}

// Prometheus /api/v1/targets — full snapshot + summary counts.
// Compatible with the legacy /api/prometheus/targets shape.
export interface Target {
  instance: string;
  job: string;
  up: 0 | 1;
  expected?: boolean;
  scrapeUrl: string;
  lastScrape: string;
  durationSec: number;
  lastError: string;
}

export interface TargetsSnapshot {
  total: number;
  up: number;
  down: number;
  downCount: number;
  unexpectedDownCount: number;
  expectedDownCount: number;
  // Alias for NetworkView compat.
  downUnexpected: number;
  targets: Target[];
  down_targets: Target[];
  unexpectedDown: Target[];
  expectedDown: Target[];
}

interface PromTarget {
  labels: Record<string, string>;
  health: 'up' | 'down' | 'unknown';
  scrapeUrl?: string;
  lastScrape?: string;
  lastScrapeDuration?: number;
  lastError?: string;
}

// Instances Prometheus scrapes although their CT/VM is stopped on purpose.
const expectedDownSet = () => new Set(loadInventory().expectedDown);

export async function collectTargets(): Promise<TargetsSnapshot> {
  const res = await axios.get(`${process.env.PROMETHEUS_URL || loadInventory().prometheus.url}/api/v1/targets`, { timeout: 5000, auth: prometheusAuth() });
  const active = (res.data?.data?.activeTargets ?? []) as PromTarget[];
  // node_exporter targets by their scrape address — lets CMD find a CT/VM instance by IP (lib/inventory nodeInstance)
  setNodeInstances(new Map(active
    .filter((t) => /node/.test(t.labels.job ?? '') && t.scrapeUrl)
    .map((t) => [new URL(t.scrapeUrl!).hostname, t.labels.instance ?? ''])));

  const targets: Target[] = active.map((t) => {
    const instance = t.labels.instance ?? '?';
    const expected = expectedDownSet().has(instance);
    return {
      instance,
      job: t.labels.job ?? '?',
      up: (t.health === 'up' ? 1 : 0) as 0 | 1,
      expected,
      scrapeUrl: t.scrapeUrl ?? '',
      lastScrape: t.lastScrape ?? '',
      durationSec: Number(t.lastScrapeDuration) || 0,
      lastError: t.lastError ?? '',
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

// Host status (Proxmox node status API) — for NodeCard.
export async function collectHostStatus(): Promise<Awaited<ReturnType<typeof getNodeStatus>> | null> {
  if (!hasProxmoxAlt()) return null;
  try {
    return await getNodeStatus();
  } catch {
    return null;
  }
}

// Host uplink rx/tx: 1h range + instant for the NodeCard sparkline.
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

// KPI tiles of the Dashboard: CPU and RAM of the Proxmox host (its node_exporter) + 24 h history for the sparklines.
// Only the host instance: an average over all node_exporters mixes in containers, and a sum counts RAM twice.
export interface KpiHistoryPoint { ts: number; cpu: number; mem: number }
export interface KpiData {
  cpu: number;
  memUsed: number;
  memTotal: number;
  history: KpiHistoryPoint[];
}

export const KPI_CPU = (win = '5m') => `100 - avg(rate(node_cpu_seconds_total{mode="idle",instance="${hostInstance()}"}[${win}])) * 100`;
export const KPI_MEM_USED = () => `node_memory_MemTotal_bytes{instance="${hostInstance()}"} - node_memory_MemAvailable_bytes{instance="${hostInstance()}"}`;
const KPI_MEM_TOTAL = () => `node_memory_MemTotal_bytes{instance="${hostInstance()}"}`;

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
  const [cpu, memUsed, memTotal, cpuRange, memRange] = await Promise.all([
    scalarSafe(KPI_CPU()),
    scalarSafe(KPI_MEM_USED()),
    scalarSafe(KPI_MEM_TOTAL()),
    queryRange(KPI_CPU(), start, end, step),
    queryRange(KPI_MEM_USED(), start, end, step),
  ]);
  const byTs = new Map<number, KpiHistoryPoint>();
  const merge = (rows: Awaited<ReturnType<typeof queryRange>>, key: 'cpu' | 'mem') => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const cur = byTs.get(ts) ?? { ts, cpu: 0, mem: 0 };
      cur[key] = Number(v) || 0;
      byTs.set(ts, cur);
    }
  };
  merge(cpuRange, 'cpu');
  merge(memRange, 'mem');
  return { cpu, memUsed, memTotal, history: Array.from(byTs.values()).sort((a, b) => a.ts - b.ts) };
}

// Full AlertsResp — {alerts, groups, silences} — for AlertsView and the Dashboard alerts card.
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

// Custom tiles (site → customTiles): each is a PromQL query, we take the value of the first series. One failing does not break the others.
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
