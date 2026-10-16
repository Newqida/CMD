// Slow-tier collectors (30 s): external services and slow-changing data.
import { serverTargets } from '@/lib/servers'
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

/** Names in the Cloudflare DNS zone that point at sites (A / AAAA / CNAME) — the domain list for /architecture. */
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
  // Compatibility with the old shape for internal consumers.
  path: string | null;
  ageSeconds: number | null;
  mtime: string | null;
  bytes: number | null;
}

// cc-app: the same folder /api/sync/snapshot writes to (bind mount of CMD_BACKUP_DIR -> /backups).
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

// Host hardware temps through Prometheus node_exporter (hwmon collector).
// Complements the BMC ambient (in normal.thermal) — the BMC gives only the inlet
// temperature. hwmon gives CPU cores, package, motherboard, NVMe etc.
//
// PromQL join with node_hwmon_sensor_label to get a human-readable label
// (e.g. "Package id 0", "Core 0"). Without a label — fallback to the sensor name.
const hostTempsQuery = (inst: string) =>
  `node_hwmon_temp_celsius{instance="${inst}"} * on(chip,sensor,instance) group_left(label) node_hwmon_sensor_label or on(chip,sensor,instance) node_hwmon_temp_celsius{instance="${inst}"}`;

export interface HostTemp {
  chip: string;
  /** driver name of the chip (node_hwmon_chip_names): coretemp, k10temp, zenpower, nct6779, nvme… */
  chipName: string;
  sensor: string;
  label: string;
  value: number;
}

export interface HostTemps {
  temps: HostTemp[];
  error: string | null;
}

// hwmon of every server of the site (its node_exporter instance from rack[].metrics.instance).
export async function collectHostTemps(): Promise<{ servers: Record<string, HostTemps> }> {
  const servers: Record<string, HostTemps> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    try {
      const [series, names] = await Promise.all([
        promQuery(hostTempsQuery(srv.instance)),
        promQuery(`node_hwmon_chip_names{instance="${srv.instance}"}`).catch(() => []),
      ]);
      const chipName = new Map(names.map((n) => [n.metric.chip, n.metric.chip_name ?? '']));
      const temps: HostTemp[] = [];
      for (const s of series) {
        const raw = Number(s.value?.[1]);
        if (!Number.isFinite(raw)) continue;
        temps.push({
          chip: s.metric.chip ?? 'unknown',
          chipName: chipName.get(s.metric.chip) ?? '',
          sensor: s.metric.sensor ?? 'unknown',
          label: s.metric.label || s.metric.sensor || '',
          value: Math.round(raw * 10) / 10,
        });
      }
      servers[srv.device] = { temps, error: null };
    } catch (err) {
      servers[srv.device] = { temps: [], error: err instanceof Error ? err.message : String(err) };
    }
  }));
  return { servers };
}

// ZeroTier network + members. Collected every 5min (slow tier) — members
// changes rarely; the ZT Central API rate limit is generous but there is no point
// pushing it. `hasCredentials` gate — without a token (dev / initial deploy)
// we return an empty snapshot and cc-app falls back to static info.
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
