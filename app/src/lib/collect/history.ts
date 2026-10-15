// Порт из aggregator (history.ts) — aggregator выведен, агрегатор живёт внутри cc-app (2026-10-05).
import { queryRange } from './prom';

// Parameterized query endpoint /agg/history?metric=X&hours=Y — не snapshot,
// а on-demand PromQL range query с локальным TTL-кэшем по ключу metric+hours.
// Заменяет /api/prometheus/resource-history (cc-app).

// cc-app компоненты ждут { labels, samples: [{ts, value}] } shape (не сырой
// Prometheus values [[ts, "str"]]). Reshape здесь чтоб компоненты работали
// без изменений.
export interface Series {
  labels: Record<string, string>;
  samples: Array<{ ts: number; value: number }>;
}

export type HistoryMetric = 'cpu' | 'mem';

// Окно rate() растёт вместе с шагом: на коротких интервалах 5 минут сгладили бы всё в прямую линию.
const METRIC_QUERY: Record<HistoryMetric, (win: number) => string> = {
  // 100 - avg by(instance) idle-rate * 100.
  cpu: (win) => `100 - (avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[${win}s])) * 100)`,
  mem: () => 'node_memory_MemTotal_bytes - node_memory_MemAvailable_bytes',
};

function autoStep(hours: number): number {
  if (hours <= 0.02) return 5;      // 30 секунд и 1 минута
  if (hours <= 0.1) return 15;      // 5 минут
  if (hours <= 0.25) return 30;     // 15 минут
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
