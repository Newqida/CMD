// Disk I/O history for the Dashboard chart.
import { hostInstance } from '@/lib/inventory'
import { queryRange } from './prom';

// Disk I/O history — read+write rates for two logical groups:
//   - sda:    the system disk (the RAID virtual disk with the Proxmox root file system)
//   - pool:   the ZFS pool = sum over its disks (sd[b-j])
//
// Returns {ts, "sda:disk:read": bps, "sda:disk:write": bps, "pool:disk:read": ..., ...}
// in the same format as zfsVdevHistory (role:vdev:direction) — so recharts + SubChart
// can be reused without changes.

export type DiskIoRange = '30s' | '1m' | '5m' | '15m' | '1h' | '1d' | '7d';
export type DiskIoMetric = 'bytes' | 'iops';

// Prometheus scrapes nodes every 10 s → the rate() window is at least 30 s.
const RANGES: Record<DiskIoRange, { seconds: number; step: number }> = {
  '30s': { seconds: 30,              step: 5 },
  '1m':  { seconds: 60,              step: 5 },
  '5m':  { seconds: 5 * 60,          step: 15 },
  '15m': { seconds: 15 * 60,         step: 30 },
  '1h':  { seconds: 3600,            step: 60 },
  '1d':  { seconds: 24 * 3600,       step: 5 * 60 },
  '7d':  { seconds: 7 * 24 * 3600,   step: 30 * 60 },
};

// PromQL templates. `%s` — rate window (2×step).
// sda: a single device, its own series
// pool: sum over all ZFS disks (sd[b-j] — data, special, slog and cache)
const HOST_INSTANCE = hostInstance();
const POOL_DEVICES_RE = 'sd[b-j]';

const QUERIES = {
  bytes: {
    sdaRead:  (w: number) => `rate(node_disk_read_bytes_total{instance="${HOST_INSTANCE}",device="sda"}[${w}s])`,
    sdaWrite: (w: number) => `rate(node_disk_written_bytes_total{instance="${HOST_INSTANCE}",device="sda"}[${w}s])`,
    poolRead:  (w: number) => `sum(rate(node_disk_read_bytes_total{instance="${HOST_INSTANCE}",device=~"${POOL_DEVICES_RE}"}[${w}s]))`,
    poolWrite: (w: number) => `sum(rate(node_disk_written_bytes_total{instance="${HOST_INSTANCE}",device=~"${POOL_DEVICES_RE}"}[${w}s]))`,
  },
  iops: {
    sdaRead:  (w: number) => `rate(node_disk_reads_completed_total{instance="${HOST_INSTANCE}",device="sda"}[${w}s])`,
    sdaWrite: (w: number) => `rate(node_disk_writes_completed_total{instance="${HOST_INSTANCE}",device="sda"}[${w}s])`,
    poolRead:  (w: number) => `sum(rate(node_disk_reads_completed_total{instance="${HOST_INSTANCE}",device=~"${POOL_DEVICES_RE}"}[${w}s]))`,
    poolWrite: (w: number) => `sum(rate(node_disk_writes_completed_total{instance="${HOST_INSTANCE}",device=~"${POOL_DEVICES_RE}"}[${w}s]))`,
  },
};

interface Row { ts: number; [key: string]: number }

interface CacheEntry {
  expiresAt: number;
  data: { data: Row[]; series: string[]; range: DiskIoRange; metric: DiskIoMetric };
}

// TTL per range: short windows must refresh quickly.
const CACHE_TTL_MS: Record<DiskIoRange, number> = { '30s': 5_000, '1m': 5_000, '5m': 5_000, '15m': 10_000, '1h': 30_000, '1d': 30_000, '7d': 30_000 };
const cache = new Map<string, CacheEntry>();

export function isValidRange(x: string): x is DiskIoRange {
  return x in RANGES;
}

export function isValidMetric(x: string): x is DiskIoMetric {
  return x === 'bytes' || x === 'iops';
}

export async function fetchDiskIoHistory(range: DiskIoRange, metric: DiskIoMetric) {
  const key = `${range}:${metric}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const cfg = RANGES[range];
  const end = Math.floor(Date.now() / 1000);
  const start = end - cfg.seconds;
  const rateWin = Math.max(30, cfg.step * 2);
  const q = QUERIES[metric];

  const [sdaR, sdaW, poolR, poolW] = await Promise.all([
    queryRange(q.sdaRead(rateWin),  start, end, cfg.step),
    queryRange(q.sdaWrite(rateWin), start, end, cfg.step),
    queryRange(q.poolRead(rateWin), start, end, cfg.step),
    queryRange(q.poolWrite(rateWin), start, end, cfg.step),
  ]);

  const byTs = new Map<number, Row>();
  const pushSeries = (series: typeof sdaR, seriesKey: string) => {
    // Every query returns 0 or 1 series — take the first if any.
    const s = series[0];
    if (!s) return;
    for (const [ts, v] of s.values) {
      const row = byTs.get(ts) ?? ({ ts } as Row);
      row[seriesKey] = Number(v) || 0;
      byTs.set(ts, row);
    }
  };

  // role:vdev:direction — format compatible with SubChart.
  pushSeries(sdaR,  'sda:disk:read');
  pushSeries(sdaW,  'sda:disk:write');
  pushSeries(poolR, 'pool:disk:read');
  pushSeries(poolW, 'pool:disk:write');

  const data = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
  const seriesSet = new Set<string>();
  for (const row of data) {
    for (const k of Object.keys(row)) if (k !== 'ts') seriesSet.add(k);
  }
  const series = Array.from(seriesSet).sort();

  const result = { data, series, range, metric };
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS[range], data: result });
  return result;
}
