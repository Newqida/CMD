// Collector behaviour with Prometheus mocked: parsing of results, errors instead of fake zeros,
// and the store keeping the last good data when a run fails.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { PromInstantResult, PromRangeResult } from '@/lib/collect/prom'

const query = vi.fn<(q: string) => Promise<PromInstantResult[]>>()
const queryRange = vi.fn<(q: string, s: number, e: number, st: number) => Promise<PromRangeResult[]>>()
vi.mock('@/lib/collect/prom', () => ({
  query: (q: string) => query(q),
  queryRange: (q: string, s: number, e: number, st: number) => queryRange(q, s, e, st),
  scalar: vi.fn(), lokiQuery: vi.fn(), lokiLogs: vi.fn(),
}))

const row = (metric: Record<string, string>, v: number | string): PromInstantResult => ({ metric, value: [0, String(v)] })

describe('collectPoolIo', () => {
  beforeEach(() => { query.mockReset() })

  it('groups the four queries by pool', async () => {
    const { collectPoolIo } = await import('@/lib/collect/collectors/normal')
    query
      .mockResolvedValueOnce([row({ zpool: 'tank' }, 100), row({ zpool: 'fast' }, 7)])   // read bytes
      .mockResolvedValueOnce([row({ zpool: 'tank' }, 200)])                                // write bytes
      .mockResolvedValueOnce([row({ zpool: 'tank' }, 3)])                                  // read ops
      .mockResolvedValueOnce([row({ zpool: 'tank' }, 'NaN')])                              // write ops
    expect(await collectPoolIo()).toEqual({
      tank: { readBps: 100, writeBps: 200, readIops: 3, writeIops: 0 },
      fast: { readBps: 7, writeBps: 0, readIops: 0, writeIops: 0 },
    })
  })
})

describe('collectKpi', () => {
  beforeEach(() => { query.mockReset(); queryRange.mockReset() })

  it('merges the 24 h CPU and memory history by timestamp', async () => {
    const { collectKpi } = await import('@/lib/collect/collectors/normal')
    query.mockResolvedValueOnce([row({}, 12.5)]).mockResolvedValueOnce([row({}, 4e9)]).mockResolvedValueOnce([row({}, 8e9)])
    queryRange
      .mockResolvedValueOnce([{ metric: {}, values: [[100, '10'], [200, '20']] }])
      .mockResolvedValueOnce([{ metric: {}, values: [[200, '5e9']] }])
    expect(await collectKpi()).toEqual({
      cpu: 12.5, memUsed: 4e9, memTotal: 8e9,
      history: [{ ts: 100, cpu: 10, mem: 0 }, { ts: 200, cpu: 20, mem: 5e9 }],
    })
  })

  it('reports no data at all, never CPU 0 %, when nobody has sent host metrics yet', async () => {
    // a site whose first server has not reported is not a broken site: the tiles show a dash and
    // /api/health stays "ok". A query that actually fails is a different story — the test below.
    const { collectKpi } = await import('@/lib/collect/collectors/normal')
    query.mockResolvedValue([])
    queryRange.mockResolvedValue([])
    expect(await collectKpi()).toBeNull()
  })

  it('passes a Prometheus error through', async () => {
    const { collectKpi } = await import('@/lib/collect/collectors/normal')
    query.mockRejectedValue(new Error('connect ECONNREFUSED'))
    queryRange.mockResolvedValue([])
    await expect(collectKpi()).rejects.toThrow(/ECONNREFUSED/)
  })
})

describe('store: a failed run keeps the last good data', () => {
  beforeEach(() => {
    vi.resetModules()
    delete (globalThis as Record<string, unknown>).__cmd_collect_store__
  })

  it('marks the old data stale with the error and keeps its timestamp', async () => {
    const store = await import('@/lib/collect/store')
    store.put('normal.test', [1, 2, 3])
    const good = store.get('normal.test')!
    store.putFailure('normal.test', 'timeout after 10000ms')
    const e = store.get<number[]>('normal.test')!
    expect(e.data).toEqual([1, 2, 3])
    expect(e).toMatchObject({ stale: true, error: 'timeout after 10000ms', ts: good.ts })
    expect(e.failedAt).toBeDefined()
  })

  it('stores {error} when there never was good data, and recovers on success', async () => {
    const store = await import('@/lib/collect/store')
    store.putFailure('normal.test', 'boom')
    expect(store.get('normal.test')!.data).toEqual({ error: 'boom' })
    store.putFailure('normal.test', 'boom again')
    expect(store.get('normal.test')!.data).toEqual({ error: 'boom again' })
    store.put('normal.test', { ok: 1 })
    expect(store.get('normal.test')).toMatchObject({ stale: false, data: { ok: 1 } })
    expect(store.get('normal.test')!.error).toBeUndefined()
  })

  it('tells change listeners about failures too', async () => {
    const store = await import('@/lib/collect/store')
    const seen: string[] = []
    store.events.on('change', ({ key }: { key: string }) => seen.push(key))
    store.put('fast.x', 1)
    store.putFailure('fast.x', 'e')
    expect(seen).toEqual(['fast.x', 'fast.x'])
  })
})
