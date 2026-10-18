// Metric snapshot types + pick(). Also imported by client components —
// so there is NO server code here. Data is collected by the collectors inside cc-app
// (src/lib/collect) and served by /api/agg/* and the SSE /api/agg/stream.

export type Level = 'fast' | 'normal' | 'ipmi' | 'slow' | 'all'

export interface AggEntry<T = unknown> {
  ts: string          // when `data` was collected
  stale: boolean      // the last run failed; `data` is the last good result
  data: T
  error?: string      // why the last run failed (only while stale)
  failedAt?: string
}

export interface AggSnapshot {
  ts: string
  level: Level
  entries: Record<string, AggEntry | undefined>
}
