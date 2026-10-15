// CPU / memory history for the Dashboard chart.
import { queryRange } from './prom';

// Parameterised query endpoint /agg/history?metric=X&hours=Y — not a snapshot,
// but an on-demand PromQL range query with a local TTL cache keyed by metric+hours.
// Replaces /api/prometheus/resource-history.

// The components expect the { labels, samples: [{ts, value}] } shape (not raw
// Prometheus values [[ts, "str"]]). Reshaped here so the components work
// unchanged.
export interface Series {
  labels: Record<string, string>;
  samples: Array<{ ts: number; value: number }>;
}

export type HistoryMetric = 'cpu' | 'mem';

// The rate() window grows with the step: on short ranges 5 minutes would flatten everything into a straight line.
const METRIC_QUERY: Record<HistoryMetric, (win: number) => string> = {
  // 100 - avg by(instance) idle-rate * 100.
  cpu: (win) => `100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[${win}s])) * 100)`,
  mem: () => 'node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes',
};

function autoStep(hours: number): number {
  if (hours <= 0.02) return 5;      // 30 seconds and 1 minute
  if (hours <= 0.1) return 15;      // 5 minutes
  if (hours <= 0.25) return 30;     // 15 minutes
  if (hours <= 6) return 60;
  if (hours <= 24) return 300;
  if (hours <= 168) return 1800;
  return 3600;
}

interface CacheEntry {
  expiresAt: number;
  data: {
    metric: HistoryMetric;
    hours: number;
    step: number;
    series: Series[];
  };
}

const cache = new Map<string, CacheEntry>();

export async function fetchHistory(metric: HistoryMetric, hoursRaw: number) {
  const hours = Math.min(720, Math.max(1 / 120, hoursRaw || 24));
  const step = autoStep(hours);
  const key = `${metric}:${hours}:${step}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.data;

  const end = Math.floor(Date.now() / 1000);
  const start = end - hours * 3600;
  const raw = await queryRange(METRIC_QUERY[metric](Math.min(300, Math.max(30, step * 4))), start, end, step);
  const series: Series[] = raw.map((r) => ({
    labels: r.metric,
    samples: (r.values ?? []).map(([ts, v]) => ({ ts, value: Number(v) || 0 })),
  }));
  const data = { metric, hours, step, series };
  cache.set(key, { expiresAt: Date.now() + Math.min(30_000, step * 1000), data });
  return data;
}

export function isValidMetric(x: string): x is HistoryMetric {
  return x === 'cpu' || x === 'mem';
}
