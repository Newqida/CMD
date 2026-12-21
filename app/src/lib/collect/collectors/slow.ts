// Slow-tier collectors (30 s): external services and slow-changing data.
import { serverTargets } from '@/lib/servers'
import { stat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { query as promQuery } from '../prom';
import { listDnsRecords, isConfigured as cfDnsConfigured } from '@/lib/cloudflare';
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
  } catch (e) {
    // no snapshot folder yet = no snapshots; EACCES or a broken mount must not look like "never synced"
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { hosts: [], path: null, ageSeconds: null, mtime: null, bytes: null };
    throw e;
  }
}

// Host hardware temps through Prometheus node_exporter (hwmon collector).
// Complements the BMC ambient (in normal.thermal) — the BMC gives only the inlet
// temperature. hwmon gives CPU cores, package, motherboard, NVMe etc.
//
// PromQL join with node_hwmon_sensor_label to get a human-readable label
// (e.g. "Package id 0", "Core 0"). Without a label — fallback to the sensor name.
const hostTempsQuery = (sel: string, by: string) =>
  `node_hwmon_temp_celsius{${sel}} * on(chip,sensor,${by}) group_left(label) node_hwmon_sensor_label{${sel}} or on(chip,sensor,${by}) node_hwmon_temp_celsius{${sel}}`;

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

/** Every hwmon sensor of one machine; `by` is the label that names it: instance here, cmd_host for an agent. */
export async function hostTempsOf(by: 'instance' | 'cmd_host', name: string): Promise<HostTemp[]> {
  const sel = `${by}="${name}"`;
  const [series, names] = await Promise.all([
    promQuery(hostTempsQuery(sel, by)),
    promQuery(`node_hwmon_chip_names{${sel}}`).catch(() => []),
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
  return temps;
}

// hwmon of every server of the site (its node_exporter instance from rack[].metrics.instance).
export async function collectHostTemps(): Promise<{ servers: Record<string, HostTemps> }> {
  const servers: Record<string, HostTemps> = {};
  await Promise.all(serverTargets().map(async (srv) => {
    try {
      servers[srv.device] = { temps: await hostTempsOf('instance', srv.instance), error: null };
    } catch (err) {
      servers[srv.device] = { temps: [], error: err instanceof Error ? err.message : String(err) };
    }
  }));
  return { servers };
}
