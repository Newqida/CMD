// Metric snapshot types + pick(). Also imported by client components —
// so there is NO server code here. Data is collected by the collectors inside cc-app
// (src/lib/collect) and served by /api/agg/* and the SSE /api/agg/stream.

export type Level = 'fast' | 'normal' | 'ipmi' | 'slow' | 'all'

export interface AggEntry<T = unknown> {
  ts: string
  stale: boolean
  data: T
}

export interface AggSnapshot {
  ts: string
  level: Level
  entries: Record<string, AggEntry | undefined>
}

// Convenience: typed access to a specific storeKey.
export function pick<T>(snap: AggSnapshot, key: string): AggEntry<T> | undefined {
  return snap.entries[key] as AggEntry<T> | undefined
}
