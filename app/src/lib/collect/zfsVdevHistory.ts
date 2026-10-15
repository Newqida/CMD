// Порт из aggregator (zfsVdevHistory.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import { queryRange } from './prom';

// Parameterized zfs-vdev history — read+write rates per-vdev merged в rows
// {ts, "role:vdev:direction": value, ...} для recharts.

export type ZfsVdevRange = '1d' | '7d' | '14d';
export type ZfsVdevMetric = 'bytes' | 'iops';

const RANGES: Record<ZfsVdevRange, { seconds: number; step: number }> = {
  '1d': { seconds: 24 * 3600, step: 5 * 60 },
  '7d': { seconds: 7 * 24 * 3600, step: 30 * 60 },
  '14d': { seconds: 14 * 24 * 3600, step: 60 * 60 },
};

interface Row { ts: number; [key: string]: number }

interface CacheEntry {
  expiresAt: number;
  data: { data: Row[]; series: string[]; range: ZfsVdevRange; metric: ZfsVdevMetric };
}

const CACHE_TTL_MS = 60_000;
const cache = new Map<string, CacheEntry>();

export function isValidRange(x: string): x is ZfsVdevRange {
  return x === '1d' || x === '7d' || x === '14d';
}

export function isValidMetric(x: string): x is ZfsVdevMetric {
  return x === 'bytes' || x === 'iops';
}

export async function fetchZfsVdevHistory(range: ZfsVdevRange, metric: ZfsVdevMetric) {
  const key = `${range}:${metric}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const cfg = RANGES[range];
  const end = Math.floor(Date.now() / 1000);
  const start = end - cfg.seconds;
  const rateWin = cfg.step * 2;
  const readQ = metric === 'bytes'
    ? `rate(zfs_vdev_read_bytes_total[${rateWin}s])`
    : `rate(zfs_vdev_read_ops_total[${rateWin}s])`;
  const writeQ = metric === 'bytes'
    ? `rate(zfs_vdev_write_bytes_total[${rateWin}s])`
    : `rate(zfs_vdev_write_ops_total[${rateWin}s])`;
  const [readS, writeS] = await Promise.all([
    queryRange(readQ, start, end, cfg.step),
    queryRange(writeQ, start, end, cfg.step),
  ]);

  const byTs = new Map<number, Row>();
  const pushSeries = (seriesList: typeof readS, direction: 'read' | 'write') => {
    for (const s of seriesList) {
      const vdev = s.metric.vdev ?? '?';
      const role = s.metric.exported_role ?? s.metric.role ?? '?';
      const seriesKey = `${role}:${vdev}:${direction}`;
      for (const [ts, v] of s.values) {
        const row = byTs.get(ts) ?? ({ ts } as Row);
        row[seriesKey] = Number(v) || 0;
        byTs.set(ts, row);
      }
    }
  };
  pushSeries(readS, 'read');
  pushSeries(writeS, 'write');

  const data = Array.from(byTs.values()).sort((a, b) => a.ts - b.ts);
  const seriesSet = new Set<string>();
  for (const row of data) {
    for (const k of Object.keys(row)) if (k !== 'ts') seriesSet.add(k);
  }
  const series = Array.from(seriesSet).sort();

  const result = { data, series, range, metric };
  cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, data: result });
  return result;
}
