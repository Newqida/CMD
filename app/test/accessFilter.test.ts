import { describe, test, expect, vi, beforeEach } from 'vitest'

// The registry's access filter asks the database what a record hangs off, so the database is stood in for.
// vi.mock is hoisted above everything, so the stand-in is built inside the factory and fetched afterwards.
vi.mock('@/lib/prisma', () => ({
  prisma: {
    location: { findUnique: vi.fn() },
    device: { findUnique: vi.fn() },
    interface: { findUnique: vi.fn() },
  },
}))
vi.mock('@/lib/registry/store', () => ({ listRecords: vi.fn() }))

const { prisma } = await import('@/lib/prisma')
const db = prisma as unknown as {
  location: { findUnique: ReturnType<typeof vi.fn> }
  device: { findUnique: ReturnType<typeof vi.fn> }
  interface: { findUnique: ReturnType<typeof vi.fn> }
}

import { maySee, mayChange, visibleRows } from '@/lib/registry/accessFilter'
import { buildAccess } from '@/lib/access'

const ONE_SITE = buildAccess([{ siteId: 1, deviceId: null, control: false }])
const ONE_DEVICE = buildAccess([{ siteId: 1, deviceId: 7, control: true }])
const NO_LIMITS = buildAccess([])

beforeEach(() => { vi.clearAllMocks() })

describe('registry rows under per-site access', () => {
  test('a device of the granted site is visible, one of another site is not', async () => {
    expect(await maySee(ONE_SITE, 'device', { id: 5, siteId: 1 })).toBe(true)
    expect(await maySee(ONE_SITE, 'device', { id: 6, siteId: 2 })).toBe(false)
  })

  test('view-only means the record cannot be changed', async () => {
    expect(await mayChange(ONE_SITE, 'device', { id: 5, siteId: 1 })).toBe(false)
  })

  test('a rack is judged by the site of its location', async () => {
    db.location.findUnique.mockResolvedValue({ siteId: 1 })
    expect(await maySee(ONE_SITE, 'rack', { id: 3, locationId: 11 })).toBe(true)
    db.location.findUnique.mockResolvedValue({ siteId: 2 })
    expect(await maySee(ONE_SITE, 'rack', { id: 4, locationId: 12 })).toBe(false)
  })

  test('an interface is judged by its device, so one named device is enough', async () => {
    db.device.findUnique.mockResolvedValue({ id: 7, siteId: 1 })
    expect(await maySee(ONE_DEVICE, 'interface', { id: 1, deviceId: 7 })).toBe(true)
    expect(await mayChange(ONE_DEVICE, 'interface', { id: 1, deviceId: 7 })).toBe(true)
    db.device.findUnique.mockResolvedValue({ id: 8, siteId: 1 })
    expect(await maySee(ONE_DEVICE, 'interface', { id: 2, deviceId: 8 })).toBe(false)
  })

  test('a cable is judged by the device at its A end', async () => {
    db.interface.findUnique.mockResolvedValue({ device: { id: 7, siteId: 1 } })
    expect(await maySee(ONE_DEVICE, 'cable', { id: 1, aInterfaceId: 100 })).toBe(true)
    db.interface.findUnique.mockResolvedValue({ device: { id: 9, siteId: 3 } })
    expect(await maySee(ONE_DEVICE, 'cable', { id: 2, aInterfaceId: 200 })).toBe(false)
  })

  test('a list keeps only what may be seen, and an unlimited person sees it untouched', async () => {
    const rows = [{ id: 1, siteId: 1 }, { id: 2, siteId: 2 }, { id: 3, siteId: 1 }]
    expect(await visibleRows(ONE_SITE, 'device', rows)).toEqual([rows[0], rows[2]])
    expect(await visibleRows(NO_LIMITS, 'device', rows)).toBe(rows)
  })

  test('a record whose owner cannot be found is not visible to a limited person', async () => {
    db.device.findUnique.mockResolvedValue(null)
    expect(await maySee(ONE_SITE, 'component', { id: 1, deviceId: 999 })).toBe(false)
  })
})
