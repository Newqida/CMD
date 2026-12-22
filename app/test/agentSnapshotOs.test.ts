import { beforeEach, describe, expect, test, vi } from 'vitest'

const update = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { agent: { update } } }))
vi.mock('fs/promises', async (real) => ({ ...(await real<object>()), mkdir: vi.fn() }))
vi.mock('@/lib/wholeFile', async (real) => ({ ...(await real<object>()), writeWhole: vi.fn() }))
vi.mock('@/lib/agentAuth', () => ({ authenticateAgent: vi.fn(async () => ({ ok: true, agent: { id: 'a1', hostname: 'pve1', site: null, siteRefId: null, isCollector: true } })) }))
vi.mock('@/lib/agents', async (real) => ({ ...(await real<object>()), recordCollectedHost: vi.fn(async () => ({ id: 'a2', created: false })) }))
vi.mock('@/lib/agentIdentity', () => ({ noteChassis: vi.fn(async () => ({})) }))
vi.mock('@/lib/registry/discovery', () => ({ propose: vi.fn(), runDiscovery: vi.fn() }))

import { POST } from '@/app/api/agent/snapshot/route'

const send = (hostname: string, os: string) => POST(new Request('http://hub/api/agent/snapshot', {
  method: 'POST',
  body: JSON.stringify({ version: 5, capturedAt: '2026-12-22T19:00:00Z', host: { hostname, os }, agent: { version: '0.7.0', revision: 'r' }, interfaces: [], disks: [] }),
}) as never)

describe('the system a report names', () => {
  beforeEach(() => update.mockReset())
  test('is remembered for the server that reports: enrolled as Debian, it says Proxmox now', async () => {
    expect((await send('pve1', 'Proxmox VE 9.2.5')).status).toBe(200)
    expect(update.mock.calls[0][0].data.os).toBe('Proxmox VE 9.2.5')
  })
  test('is not taken from the machine a collector reads', async () => {
    expect((await send('old-win', 'Windows Server 2008')).status).toBe(200)
    expect(update.mock.calls[0][0].data).not.toHaveProperty('os')
  })
})
