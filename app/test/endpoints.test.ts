import { describe, test, expect, vi, beforeEach } from 'vitest'

// The cache reads the site's connections through Prisma; the client is stood in for, and the secret of a
// connection is sealed the same way the real one is.
vi.mock('@/lib/prisma', () => ({
  prisma: {
    site: { findFirst: vi.fn() },
    connection: { findMany: vi.fn() },
  },
}))
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }))

const { prisma } = await import('@/lib/prisma')
const db = prisma as unknown as {
  site: { findFirst: ReturnType<typeof vi.fn> }
  connection: { findMany: ReturnType<typeof vi.fn> }
}

import { endpoint, refreshEndpoints } from '@/lib/collect/endpoints'
import { sealFields } from '@/lib/secretBox'

const KEY = { CMD_SECRET_KEY: Buffer.alloc(32, 3).toString('base64') } as unknown as NodeJS.ProcessEnv

beforeEach(() => {
  vi.clearAllMocks()
  // the cache lives on globalThis so that a sync caller can reach it; each test starts from nothing
  delete (globalThis as unknown as Record<string, unknown>).__cmd_site_endpoints__
  process.env.CMD_SECRET_KEY = KEY.CMD_SECRET_KEY
})

describe('where the site reads its data from', () => {
  test('nothing stored: no endpoint, so the caller falls back to .env', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([])
    await refreshEndpoints(true)
    expect(endpoint('prometheus')).toBeNull()
  })

  test('a stored address is handed to the client', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([{ kind: 'prometheus', url: 'http://10.0.0.5:9090', secret: null }])
    await refreshEndpoints(true)
    expect(endpoint('prometheus')?.url).toBe('http://10.0.0.5:9090')
    expect(endpoint('loki')).toBeNull()
  })

  test('a user and a password become basic auth; a token becomes a bearer', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([
      { kind: 'prometheus', url: 'http://p', secret: sealFields({ username: 'cmd', password: 'pw' }, KEY) },
      { kind: 'loki', url: 'http://l', secret: sealFields({ token: 'abc' }, KEY) },
    ])
    await refreshEndpoints(true)
    expect(endpoint('prometheus')?.auth).toEqual({ username: 'cmd', password: 'pw' })
    expect(endpoint('prometheus')?.token).toBeUndefined()
    expect(endpoint('loki')?.token).toBe('abc')
    expect(endpoint('loki')?.auth).toBeUndefined()
  })

  test('two rows of one kind: the first one wins, since the clients use one address', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([
      { kind: 'prometheus', url: 'http://first', secret: null },
      { kind: 'prometheus', url: 'http://second', secret: null },
    ])
    await refreshEndpoints(true)
    expect(endpoint('prometheus')?.url).toBe('http://first')
  })

  test('a database that will not answer leaves the previous addresses in place', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([{ kind: 'prometheus', url: 'http://known', secret: null }])
    await refreshEndpoints(true)
    db.connection.findMany.mockRejectedValue(new Error('database is down'))
    await refreshEndpoints(true)
    expect(endpoint('prometheus')?.url).toBe('http://known')
  })

  test('no site at all is not an error: everything falls back to .env', async () => {
    db.site.findFirst.mockResolvedValue(null)
    await refreshEndpoints(true)
    expect(endpoint('prometheus')).toBeNull()
  })

  test('without force the cache is not read again right away', async () => {
    db.site.findFirst.mockResolvedValue({ id: 1 })
    db.connection.findMany.mockResolvedValue([])
    await refreshEndpoints(true)
    await refreshEndpoints()
    expect(db.connection.findMany).toHaveBeenCalledTimes(1)
  })
})
