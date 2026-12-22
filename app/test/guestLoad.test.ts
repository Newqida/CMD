import { beforeEach, describe, expect, it, vi } from 'vitest'

const query = vi.fn(), queryRange = vi.fn()
vi.mock('@/lib/collect/prom', () => ({ query: (...a: unknown[]) => query(...a), queryRange: (...a: unknown[]) => queryRange(...a) }))
import { guestLoadFromMetrics } from '@/lib/guestLoad'
import { fetchStorageIo } from '@/lib/collect/storageIoHistory'
import type { StorageLayout } from '@/lib/collect/storageLayout'

beforeEach(() => { query.mockReset(); queryRange.mockReset() })

describe('the load of the guests of another machine', () => {
  it('puts the rates of this moment in the last point, and leaves out what nobody counted', async () => {
    queryRange.mockResolvedValue([{ metric: { vmid: '101' }, values: [[60, '0.1'], [120, '0.2']] }])
    query.mockImplementation(async (q: string) => (q.includes('receive') ? [{ metric: { vmid: '101' }, value: [125, '40'] }, { metric: { vmid: '999' }, value: [125, '1'] }] : []))
    expect(await guestLoadFromMetrics('cmd_host="a"')).toEqual({ 101: [{ ts: 60, cpu: 0.1 }, { ts: 120, cpu: 0.2, netin: 40 }] })
  })
})

describe('the disk load of another machine', () => {
  const layout = { root: { kind: 'lvm', name: 'pve', used: 0, total: 0, devices: ['sda'] }, pools: [], storages: [] } as unknown as StorageLayout
  const now = (q: string) => Promise.resolve([{ metric: { device: 'sda' }, value: [1, q.includes('read') ? '5' : '6'] }])

  it('has a point for this moment before the first step of a long range has passed', async () => {
    queryRange.mockResolvedValue([]); query.mockImplementation(now)
    const { data } = await fetchStorageIo('1d', 'bytes', 'pools', { layout, sel: 'cmd_host="new"' })
    expect(data).toEqual([{ ts: expect.any(Number), 'root:read': 5, 'root:write': 6 }])
  })
  it('stays empty where nobody measures the disks', async () => {
    queryRange.mockResolvedValue([]); query.mockResolvedValue([])
    expect((await fetchStorageIo('1d', 'bytes', 'pools', { layout, sel: 'cmd_host="none"' })).data).toEqual([])
  })
  it('asks for this moment every time, and for the line once in a while', async () => {
    queryRange.mockResolvedValue([]); query.mockImplementation(now)
    for (let i = 0; i < 2; i++) await fetchStorageIo('7d', 'bytes', 'pools', { layout, sel: 'cmd_host="twice"' })
    expect(queryRange).toHaveBeenCalledTimes(2)
    expect(query).toHaveBeenCalledTimes(4)
  })
})
