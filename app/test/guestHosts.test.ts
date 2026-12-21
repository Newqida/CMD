import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {
  source: { findMany: vi.fn(async () => [{ id: 's1', hostId: 'host' }]) },
  agent: { findMany: vi.fn(async () => []) },
} }))
vi.mock('@/lib/registry/snapshot', () => ({ readSnapshots: vi.fn(async () => [
  { host: { hostname: 'collector', virt: 'lxc' }, interfaces: [{ name: 'eth0', mac: 'bc:24:11:00:00:01', state: 'up' }] },
  { host: { hostname: 'lost', virt: 'kvm' }, interfaces: [{ name: 'ens18', mac: 'bc:24:11:00:00:09', state: 'up' }] },
  { host: { hostname: 'iron' }, interfaces: [{ name: 'eno1', mac: '00:11:22:33:44:55', state: 'up' }] },
]) }))
vi.mock('@/lib/sourceStore', () => ({ readSource: vi.fn(async () => ({ at: '', readings: {
  '/nodes/pve/lxc/131/config': { at: 0, data: { hostname: 'collector', net0: 'name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:00:01,ip=dhcp' } },
} })) }))
vi.mock('@/lib/proxmox', () => ({ hasCredentials: () => false, listGuests: vi.fn(async () => []), getGuestConfig: vi.fn(async () => null) }))
vi.mock('@/lib/pveRemote', () => ({ remoteTarget: vi.fn() }))

import { guestHosts } from '@/lib/guestHosts'

describe('guestHosts', () => {
  it('finds a CT by its MAC among the guests a collector read, keeps an admin choice, leaves iron alone', async () => {
    const hosts = await guestHosts([
      { id: 'c', hostname: 'collector', runsOnId: null },
      { id: 'l', hostname: 'lost', runsOnId: null },
      { id: 'i', hostname: 'iron', runsOnId: null },
      { id: 'm', hostname: 'vmware-vm', runsOnId: 'i' },
      { id: 'host', hostname: 'pve', runsOnId: null },
    ])
    expect(hosts.get('c')).toEqual({ id: 'host', vmid: 131, how: 'mac' })
    expect(hosts.get('m')).toEqual({ id: 'i', vmid: null, how: 'manual' })
    expect(hosts.has('l')).toBe(false)
    expect(hosts.has('i')).toBe(false)
  })
})
