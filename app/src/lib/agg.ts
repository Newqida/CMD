// Типы snapshot'а метрик + pick(). Импортируется и клиентскими компонентами —
// поэтому здесь НЕТ серверного кода. Данные собирают коллекторы внутри cc-app
// (src/lib/collect, бывший aggregator aggregator), отдают /api/agg/* и SSE /api/agg/stream.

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

// Convenience: типизированный доступ к конкретному storeKey.
export function pick<T>(snap: AggSnapshot, key: string): AggEntry<T> | undefined {
  return snap.entries[key] as AggEntry<T> | undefined
}
