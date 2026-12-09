import { describe, test, expect, vi, beforeEach } from 'vitest'

// recordCollectedHost is the one place where an agent may speak about a machine other than itself, so what
// it refuses matters as much as what it writes. The database is stood in for; the rules are the subject.
vi.mock('@/lib/prisma', () => {
  const agent = {
    findUnique: vi.fn(),
    update: vi.fn(async () => ({ id: 'row' })),
    create: vi.fn(async () => ({ id: 'new' })),
  }
  return { prisma: { agent } }
})
vi.mock('@/lib/sites', () => ({ defaultSite: vi.fn(async () => ({ id: 1 })) }))

const { prisma } = await import('@/lib/prisma')
const { recordCollectedHost } = await import('@/lib/agents')

const agent = prisma.agent as unknown as {
  findUnique: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  create: ReturnType<typeof vi.fn>
}

const collector = { id: 'collector-1', site: 'Warsaw', siteRefId: 2 }

beforeEach(() => {
  agent.findUnique.mockReset()
  agent.update.mockReset().mockResolvedValue({ id: 'row' })
  agent.create.mockReset().mockResolvedValue({ id: 'new' })
})

describe('a host a collector reports', () => {
  test('a machine nobody knew yet gets a row, in the collector’s own site', async () => {
    agent.findUnique.mockResolvedValue(null)
    const result = await recordCollectedHost({ collector, hostname: 'SRV-OLD-01', os: 'Windows Server 2012 R2' })

    expect(result).toEqual({ id: 'new', created: true })
    const written = agent.create.mock.calls[0][0].data
    expect(written.hostname).toBe('SRV-OLD-01')
    expect(written.collectorId).toBe('collector-1')
    expect(written.siteRefId).toBe(2)
    expect(written.site).toBe('Warsaw')
    expect(written.os).toBe('Windows Server 2012 R2')
  })

  test('a machine that is already collected is updated, not duplicated', async () => {
    agent.findUnique.mockResolvedValue({ id: 'row', tokenHash: null, collectorId: 'collector-1' })
    const result = await recordCollectedHost({ collector, hostname: 'srv-old-01' })

    expect(result).toEqual({ id: 'row', created: false })
    expect(agent.create).not.toHaveBeenCalled()
    expect(agent.update.mock.calls[0][0].where).toEqual({ id: 'row' })
  })

  test('a server that reports for itself is never overwritten by what somebody else says', async () => {
    agent.findUnique.mockResolvedValue({ id: 'row', tokenHash: 'a-real-token-hash', collectorId: null })
    const result = await recordCollectedHost({ collector, hostname: 'srv-01' })

    expect(result).toEqual({ ok: false, reason: 'own-agent' })
    expect(agent.update).not.toHaveBeenCalled()
    expect(agent.create).not.toHaveBeenCalled()
  })

  test('a hostname that is not one is refused before any write', async () => {
    for (const bad of ['-leading-dash', 'two words', '../escape', '']) {
      expect(await recordCollectedHost({ collector, hostname: bad })).toEqual({ ok: false, reason: 'bad-hostname' })
    }
    expect(agent.findUnique).not.toHaveBeenCalled()
  })

  test('a collector with no site of its own passes that on rather than guessing one', async () => {
    agent.findUnique.mockResolvedValue(null)
    await recordCollectedHost({ collector: { id: 'c', site: null, siteRefId: null }, hostname: 'box' })
    const written = agent.create.mock.calls[0][0].data
    expect(written.siteRefId).toBeNull()
    expect(written.site).toBeNull()
  })
})
