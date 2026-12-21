import { describe, expect, it, vi } from 'vitest'

const GB = 1024 ** 3
vi.mock('@/lib/collect/prom', () => ({ query: async () => [{ metric: { mountpoint: '/', device: 'rootfs', fstype: 'root' }, value: [0, '1'] }] }))
vi.mock('@/lib/inventory', () => ({ hostInstance: () => 'x', prometheusConfigured: () => true }))
vi.mock('@/lib/proxmox', () => ({
  hasCredentials: () => true,
  listZfsPools: async () => [{ name: 'tank', health: 'ONLINE', size: 10 * GB, alloc: GB, free: 9 * GB, frag: 0, dedup: 1 }],
  getZfsPool: async () => ({ children: [] }),
  listPhysicalDisks: async () => [],
  listLvm: async () => [{ name: 'pve', size: GB, free: 0, pvs: ['/dev/sda3'] }],
  getNodeStatus: async () => ({ rootfs: { used: 1, total: 2 } }),
  listStorages: async () => ['local', 'Backups', 'Fast', 'Data'].map((storage) => ({ storage, type: 'dir', content: '', total: GB, used: 0, active: 1 })),
  listStorageConfig: async () => [
    { storage: 'local', path: '/var/lib/vz' }, { storage: 'Backups', path: '/tank/Backups' }, { storage: 'Fast', pool: 'tank/vm' }, { storage: 'Data', vgname: 'pve' },
  ],
}))

describe('what a storage lives on', () => {
  it('a folder of a pool is the pool\'s even when only the root file system is known', async () => {
    const { collectStorageLayout } = await import('@/lib/collect/storageLayout')
    const l = await collectStorageLayout({ target: {} as never, sel: 'cmd_host="pve"' })
    expect(Object.fromEntries(l!.storages.map((s) => [s.storage, s.on]))).toEqual({ local: 'root', Backups: 'zfs:tank', Fast: 'zfs:tank', Data: 'lvm:pve' })
  })
})
