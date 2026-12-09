import { describe, test, expect } from 'vitest'
import { readEntry } from '@/lib/useAggEntry'
import type { AggEntry } from '@/lib/agg'

const NOW = Date.parse('2026-12-09T12:00:30.000Z')
const TS = '2026-12-09T12:00:00.000Z'

function entry<T>(data: T, extra: Partial<AggEntry<T>> = {}): AggEntry<T> {
  return { ts: TS, stale: false, data, ...extra } as AggEntry<T>
}

describe('readEntry', () => {
  test('a missing key gives no data and keeps the loading flag', () => {
    const st = readEntry(undefined, true, NOW)
    expect(st.exists).toBe(false)
    expect(st.data).toBeNull()
    expect(st.loading).toBe(true)
  })

  test('good data is passed through with its age', () => {
    const st = readEntry(entry({ cpu: 12.5 }), false, NOW)
    expect(st.data).toEqual({ cpu: 12.5 })
    expect(st.error).toBeNull()
    expect(st.ageSec).toBe(30)
  })

  test('a collector that never succeeded gives no data, only the error', () => {
    // lib/collect/store.ts writes `data: { error }` when there is no earlier good result —
    // handing that object to a tile is what blanked the dashboard on a fresh site
    const st = readEntry(entry({ error: 'no data: node_cpu_seconds_total' }, { stale: true }), false, NOW)
    expect(st.data).toBeNull()
    expect(st.error).toBe('no data: node_cpu_seconds_total')
    expect(st.exists).toBe(true)
  })

  test('a failed run keeps the last good data and says why it is stale', () => {
    const st = readEntry(entry({ cpu: 3 }, { stale: true, error: 'timeout' }), false, NOW)
    expect(st.data).toEqual({ cpu: 3 })
    expect(st.stale).toBe(true)
    expect(st.staleReason).toBe('timeout')
  })

  test('a source that is switched off keeps its data and reports configured: false', () => {
    const st = readEntry(entry({ configured: false, items: [] }), false, NOW)
    expect(st.configured).toBe(false)
    expect(st.data).toEqual({ configured: false, items: [] })
  })

  test('a collector that is switched off gives no data, only the flag', () => {
    // the registry writes `{ disabled: true }` for a module that is off or a source that is not set up —
    // another marker that must never reach a tile as data
    const st = readEntry(entry({ disabled: true }), false, NOW)
    expect(st.disabled).toBe(true)
    expect(st.data).toBeNull()
  })

  test('an unparsable timestamp gives no age instead of NaN', () => {
    const st = readEntry(entry({ cpu: 1 }, { ts: 'not a date' }), false, NOW)
    expect(st.ageSec).toBeNull()
  })
})
