// Normal-tier collectors (5 s): Proxmox API + Prometheus.
import axios from 'axios';
import { listGuests, listStorages, listTasks, getGuestRrd, type GuestRrdPoint, hasCredentials as hasProxmox, type ProxmoxGuest, type ProxmoxStorage, type ProxmoxTask } from '@/lib/proxmox';
import { query, queryRange } from '../prom';
import { rate } from '../rate';
import { loadInventory, hostInstance, prometheusAuth, setNodeInstances } from '@/lib/inventory';
import { serverTargets } from '@/lib/servers';
import { getNodeStatus, listBackupContent, hasCredentials as hasProxmoxAlt } from '@/lib/proxmox';
import {
  getActiveAlerts,
  getRules,
  getSilences,
  type AmAlert,
  type PromRuleGroup,
  type AmSilence,
} from '@/lib/alertmanager';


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


// The server list for the page (no secrets): the selector in the "Server" section and its options.
export async function collectServers() {
  return serverTargets().map(({ device, title, isHost, fanControl }) => ({ device, title, isHost, fanControl }));
}

// Live I/O of every ZFS pool of the host (node_exporter zpool kstats): bytes and operations per second.
export interface PoolIo { readBps: number; writeBps: number; readIops: number; writeIops: number }
export async function collectPoolIo(other?: string, win = '2m'): Promise<Record<string, PoolIo>> {
  const sel = other ?? `instance="${hostInstance()}"`;
  const [r, w, ri, wi] = await Promise.all([
    query(`sum by (zpool) (${rate(`node_zfs_zpool_dataset_nread{${sel}}`, win)})`),
    query(`sum by (zpool) (${rate(`node_zfs_zpool_dataset_nwritten{${sel}}`, win)})`),
    query(`sum by (zpool) (${rate(`node_zfs_zpool_dataset_reads{${sel}}`, win)})`),
    query(`sum by (zpool) (${rate(`node_zfs_zpool_dataset_writes{${sel}}`, win)})`),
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

// A site whose servers report through agents has no targets of its own: the hub scrapes nobody, each
// server scrapes itself with its own vmagent and pushes what it found. Asking the store what it scrapes
// answers "nothing", and this page said "0 of 0 answer" on an installation where two scrapes per server
// were arriving every minute — which reads as "nothing is monitored" to the one person most likely to
// be looking. The question is still a fair one; it just has to be put to the data that did arrive.
async function targetsFromPushedMetrics(): Promise<Target[]> {
  // Two questions, because the store answers them separately: what the last scrape found, and how long
  // ago it arrived. `last_over_time` over six hours rather than a plain `up`, so a server that fell
  // silent an hour ago is still in the list — that one is the whole point of looking at this page.
  const last = await query('last_over_time(up[6h])');
  // The age is computed inside the store, not here: these are two machines and two clocks, and the
  // difference between them would be read as staleness. `tlast_over_time` is the time of the last raw
  // sample; `timestamp()` is not, whatever its name suggests — it gives the time the query was
  // evaluated, which on this store is rounded down by as much as five minutes and is the same for a
  // server reporting every half minute and one that stopped yesterday.
  let ageSec = new Map<string, number>();
  const key = (m: Record<string, string>) => `${m.cmd_host ?? ''}|${m.job ?? ''}|${m.instance ?? ''}`;
  try {
    ageSec = new Map((await query('time() - tlast_over_time(up[6h])')).map((s) => [key(s.metric), Number(s.value[1])]));
  } catch {
    // tlast_over_time is this store's own; a plain Prometheus does not have it. Without the age the
    // counts are still right — only the "scraped" column goes empty, which is better than a wrong time.
  }
  const now = Date.now();
  const expected = expectedDownSet();
  return last.map((s) => {
    // The server's name, not 127.0.0.1:9100: every agent scrapes itself on the same loopback address,
    // so the address alone would name them all the same. It stays as the row's tooltip.
    const host = s.metric.cmd_host || s.metric.instance || '?';
    const age = ageSec.get(key(s.metric));
    // Pushed metrics go stale by silence rather than by a failed scrape. vmagent sends every few seconds,
    // an older one every 30, so five minutes is ten sends: late enough that a slow network does not flap the state, early
    // enough that a server which stopped is not called healthy for long.
    const fresh = age === undefined || age < 5 * 60;
    return {
      instance: host,
      job: s.metric.job ?? '?',
      up: (fresh && s.value[1] === '1' ? 1 : 0) as 0 | 1,
      expected: expected.has(host),
      scrapeUrl: s.metric.instance ?? '',
      lastScrape: age === undefined ? '' : new Date(now - age * 1000).toISOString(),
      durationSec: 0,     // how long the scrape took is known on the server; the hub never sees it
      lastError: '',
    };
  });
}

export async function collectTargets(): Promise<TargetsSnapshot> {
  let active: PromTarget[] = [];
  let reachError: unknown = null;
  try {
    const res = await axios.get(`${process.env.PROMETHEUS_URL || loadInventory().prometheus.url}/api/v1/targets`, { timeout: 5000, auth: prometheusAuth() });
    active = (res.data?.data?.activeTargets ?? []) as PromTarget[];
  } catch (e) {
    // A store that keeps no targets at all may answer this with an error rather than an empty list.
    // Whether it is that or an unreachable store is decided below: the fallback needs the same store,
    // so if it cannot be read either, the original error is the one worth reporting.
    reachError = e;
  }
  // node_exporter targets by their scrape address — lets CMD find a CT/VM instance by IP (lib/inventory nodeInstance)
  setNodeInstances(new Map(active
    .filter((t) => /node/.test(t.labels.job ?? '') && t.scrapeUrl)
    .map((t) => [new URL(t.scrapeUrl!).hostname, t.labels.instance ?? ''])));

  if (active.length === 0) {
    try {
      const pushed = await targetsFromPushedMetrics();
      return summarise(pushed);
    } catch (e) {
      throw reachError ?? e;
    }
  }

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
  return summarise(targets);
}

// One summary for both roads, so a count never means one thing scraped and another pushed.
function summarise(targets: Target[]): TargetsSnapshot {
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


async function listVzdumps(): Promise<UnifiedBackup[]> {
  return (await listBackupContent()).copies.map((v) => ({
    kind: 'vzdump' as const,
    name: v.volid.split('/').pop() ?? v.volid,
    volid: v.volid,
    vmid: v.vmid,
    format: v.format,
    size: v.size,
    ctime: v.ctime,
    protected: v.protected === 1,
  }));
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
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];   // folder not mounted — no database dumps here
    throw e;
  }
}

export async function collectBackups(): Promise<UnifiedBackup[]> {
  const [vz, pg] = await Promise.all([listVzdumps(), listPgDumps()]);
  return [...vz, ...pg].sort((a, b) => b.ctime - a.ctime);
}

// Host status (Proxmox node status API) — for NodeCard.
export async function collectHostStatus(): Promise<Awaited<ReturnType<typeof getNodeStatus>> | null> {
  if (!hasProxmoxAlt()) return null;
  return getNodeStatus();
}

// Host uplink rx/tx: 1h range + instant for the NodeCard sparkline.
export interface PromSample { ts: number; value: number }
export interface NetIoSnapshot {
  rx: PromSample[];
  tx: PromSample[];
  rxNow: number;
  txNow: number;
}

/** sel — which machine and which cards: by default this installation's host and its uplink from site.json */
/** ready — the matcher of a host whose network comes as rates and not counters, tried when there are no counters */
export async function collectNetIo(sel?: string, ready?: string, win = '5m'): Promise<NetIoSnapshot> {
  if (!sel) {
    const uplinkNic = loadInventory().rack.find((r) => r.metrics?.nics?.length)?.metrics?.nics?.[0] ?? 'eth0';
    sel = `instance="${hostInstance()}",device="${uplinkNic}"`;
  }
  const rxQ = (w: string) => `sum(${rate(`node_network_receive_bytes_total{${sel}}`, w)})${ready ? ` or avg(cmd_node_network_receive_bytes_per_second{${ready}})` : ''}`;
  const txQ = (w: string) => `sum(${rate(`node_network_transmit_bytes_total{${sel}}`, w)})${ready ? ` or avg(cmd_node_network_transmit_bytes_per_second{${ready}})` : ''}`;
  const end = Math.floor(Date.now() / 1000);
  const start = end - 3600;
  const [rxRange, txRange, rxNowRows, txNowRows] = await Promise.all([
    queryRange(rxQ('5m'), start, end, 60),
    queryRange(txQ('5m'), start, end, 60),
    query(rxQ(win)),
    query(txQ(win)),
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

// KPI tiles of the Dashboard: CPU and RAM of the Proxmox host (its node_exporter) + 24 h history for the sparklines.
// Only the host instance: an average over all node_exporters mixes in containers, and a sum counts RAM twice.
export interface KpiHistoryPoint { ts: number; cpu: number; mem: number }
export interface KpiData {
  cpu: number;
  memUsed: number;
  memTotal: number;
  history: KpiHistoryPoint[];
}

const hostSel = () => `instance="${hostInstance()}"`;
// a host the site's collector reads gives a ready percentage instead of counters (lib/sourceReadings.ts)
export const KPI_CPU = (win = '5m', sel = hostSel()) => `100 - avg(${rate(`node_cpu_seconds_total{mode="idle",${sel}}`, win)}) * 100 or avg(cmd_node_cpu_percent{${sel}})`;
export const KPI_MEM_USED = (sel = hostSel()) => `node_memory_MemTotal_bytes{${sel}} - node_memory_MemAvailable_bytes{${sel}}`;
const KPI_MEM_TOTAL = (sel = hostSel()) => `node_memory_MemTotal_bytes{${sel}}`;

// A KPI value is never invented: an empty answer gives null, and the tile shows a dash instead of 0 %.
// A query that fails outright still throws — a broken Prometheus must be visible as a broken collector,
// while a site whose first server has not reported yet is simply a site with no data, not a fault.
async function scalarOrNull(promql: string): Promise<number | null> {
  const rows = await query(promql);
  const v = Number(rows[0]?.value[1]);
  return Number.isFinite(v) ? v : null;
}

/** win — over how long the load of this moment is taken */
export async function collectKpi(sel = hostSel(), win = '5m'): Promise<KpiData | null> {
  const end = Math.floor(Date.now() / 1000);
  const start = end - 24 * 60 * 60;
  const step = 15 * 60;
  const [cpu, memUsed, memTotal, cpuRange, memRange] = await Promise.all([
    scalarOrNull(KPI_CPU(win, sel)),
    scalarOrNull(KPI_MEM_USED(sel)),
    scalarOrNull(KPI_MEM_TOTAL(sel)),
    queryRange(KPI_CPU('5m', sel), start, end, step),
    queryRange(KPI_MEM_USED(sel), start, end, step),
  ]);
  // nobody is reporting host metrics yet (a fresh site, before the first agent): no data, no fault
  if (cpu === null || memUsed === null || memTotal === null) return null;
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
