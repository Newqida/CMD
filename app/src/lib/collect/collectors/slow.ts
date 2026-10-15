// Порт из aggregator (collectors/slow.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import { hostInstance } from '@/lib/inventory'
import { stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import {
  getAnalytics,
  getCountries,
  hasCredentials as hasCloudflare,
  type AnalyticsDaily,
  type AnalyticsTotals,
  type CountryEntry,
} from '../clients/cloudflare';
import { query as promQuery } from '../prom';
import { listDnsRecords, isConfigured as cfDnsConfigured } from '@/lib/cloudflare';
import {
  getNetwork as ztGetNetwork,
  getMembers as ztGetMembers,
  hasCredentials as hasZerotier,
  type NetworkInfo as ZtNetworkInfo,
  type Member as ZtMember,
} from '../clients/zerotier';

export interface CloudflareSnapshot {
  totals: AnalyticsTotals | null;
  daily: AnalyticsDaily[];
  countries: CountryEntry[];
}

/** Имена из DNS-зоны Cloudflare, которые ведут на сайты (A / AAAA / CNAME) — список доменов для /architecture. */
export interface DnsName { name: string; type: string; proxied: boolean }

export async function collectDnsNames(): Promise<DnsName[]> {
  if (!cfDnsConfigured()) return [];
  const records = await listDnsRecords();
  return records
    .filter((r) => ['A', 'AAAA', 'CNAME'].includes(r.type) && !r.name.startsWith('*') && !r.name.startsWith('_'))
    .map((r) => ({ name: r.name.toLowerCase(), type: r.type, proxied: !!r.proxied }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function collectCloudflare(): Promise<CloudflareSnapshot> {
  if (!hasCloudflare()) {
    return { totals: null, daily: [], countries: [] };
  }
  const [analytics, countries] = await Promise.all([getAnalytics(7), getCountries(23)]);
  return { totals: analytics.totals, daily: analytics.daily, countries };
}

export interface HostSummary {
  hostname: string;
  capturedAt: string;
  ageSec: number;
  bytes: number;
}

export interface SnapshotAge {
  hosts: HostSummary[];
  // Совместимость со старой shape для внутренних консюмеров.
  path: string | null;
  ageSeconds: number | null;
  mtime: string | null;
  bytes: number | null;
}

// cc-app: тот же каталог, куда пишет /api/sync/snapshot (bind /pool/Backups/cmd-postgres -> /backups).
const SNAPSHOT_DIR = process.env.SNAPSHOTS_DIR ?? '/backups/snapshots';

export async function collectSnapshotAge(): Promise<SnapshotAge> {
  try {
    const files = await readdir(SNAPSHOT_DIR);
    const jsons = files.filter((f) => f.endsWith('.json')).sort();
    const hosts: HostSummary[] = [];
    let first: { path: string; mtimeMs: number; size: number } | null = null;
    for (const f of jsons) {
      const full = join(SNAPSHOT_DIR, f);
      const st = await stat(full);
      const hostname = f.replace(/\.json$/, '');
      hosts.push({
        hostname,
        capturedAt: new Date(st.mtimeMs).toISOString(),
        ageSec: Math.floor((Date.now() - st.mtimeMs) / 1000),
        bytes: st.size,
      });
      if (!first) first = { path: full, mtimeMs: st.mtimeMs, size: st.size };
    }
    return {
      hosts,
      path: first?.path ?? null,
      ageSeconds: first ? Math.floor((Date.now() - first.mtimeMs) / 1000) : null,
      mtime: first ? new Date(first.mtimeMs).toISOString() : null,
      bytes: first?.size ?? null,
    };
  } catch {
    return { hosts: [], path: null, ageSeconds: null, mtime: null, bytes: null };
  }
}

// Host hardware temps через Prometheus node_exporter (hwmon collector).
// Дополняет IPMI Ambient (в normal.thermal) — IPMI отдаёт только inlet
// температуру. hwmon даёт CPU cores, package, motherboard, NVMe и т.д.
//
// PromQL join c node_hwmon_sensor_label чтобы получить human-readable label
// (e.g. "Package id 0", "Core 0"). Если label отсутствует — fallback на sensor.
const HOST_TEMPS_HOST = hostInstance();
const HOST_TEMPS_QUERY = `node_hwmon_temp_celsius{instance="${HOST_TEMPS_HOST}"} * on(chip,sensor,instance) group_left(label) node_hwmon_sensor_label or on(chip,sensor,instance) node_hwmon_temp_celsius{instance="${HOST_TEMPS_HOST}"}`;

export interface HostTemp {
  chip: string;
  sensor: string;
  label: string;
  value: number;
}

export interface HostTemps {
  temps: HostTemp[];
  error: string | null;
}

export async function collectHostTemps(): Promise<HostTemps> {
  try {
    const series = await promQuery(HOST_TEMPS_QUERY);
    const temps: HostTemp[] = [];
    for (const s of series) {
      const raw = Number(s.value?.[1]);
      if (!Number.isFinite(raw)) continue;
      temps.push({
        chip: s.metric.chip ?? 'unknown',
        sensor: s.metric.sensor ?? 'unknown',
        label: s.metric.label || s.metric.sensor || '',
        value: Math.round(raw * 10) / 10,
      });
    }
    return { temps, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { temps: [], error: msg };
  }
}

// ZeroTier network + members. Collected every 5min (slow tier) — members
// редко меняются, у ZT Central API rate limit достаточно щедрый но нет смысла
// толкать. `hasCredentials` gate — если токена нет (dev / initial deploy),
// возвращаем пустой snapshot, cc-app fallback'ит на статическую инфу.
export interface ZerotierSnapshot {
  configured: boolean;
  network: ZtNetworkInfo | null;
  members: ZtMember[];
  error: string | null;
}

export async function collectZerotier(): Promise<ZerotierSnapshot> {
  if (!hasZerotier()) {
    return { configured: false, network: null, members: [], error: null };
  }
  try {
    const [network, members] = await Promise.all([ztGetNetwork(), ztGetMembers()]);
    return { configured: true, network, members, error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { configured: true, network: null, members: [], error: msg };
  }
}
