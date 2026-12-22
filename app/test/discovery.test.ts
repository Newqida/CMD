// What the machines say about themselves goes into Inventory without a question, so the cases where it must NOT are
// kept here: a person's word, a disk of a machine nobody reads, a bay number known better than a system name.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ devices: [] as unknown[], components: [] as unknown[], interfaces: [] as unknown[], cables: [] as unknown[], seen: [] as unknown[] }))
vi.mock('@/lib/prisma', () => ({ prisma: {
  device: { findMany: async () => db.devices }, component: { findMany: async () => db.components }, interface: { findMany: async () => db.interfaces }, cable: { findMany: async () => db.cables },
  changeLog: { findMany: async () => [] }, agent: { findMany: async () => [] },
  discovery: { findMany: async ({ where }: { where: { state?: string } }) => (where.state === 'ignored' ? [] : db.seen) },
} }))
import { propose } from '@/lib/registry/discovery'

const dev = { id: 1, slug: 'r630', name: 'r630', serial: 'X', monitored: true, role: 'server', model: '', templateId: null }
const disk = (more = {}) => ({ id: 7, kind: 'disk', deviceId: 1, serial: 'S1', slot: 'bay 0', status: 'active', manualFields: [] as string[], ...more })
const seenDisk = (more = {}) => ({ serial: 'S1', model: 'SSD', device: 'r630', slot: 'bay 0', source: 'snapshot', ...more })
const heard = (key: string, daysAgo: number, device = 'r630') => ({ key, lastSeenAt: new Date(Date.now() - daysAgo * 86_400_000), data: { device } })

beforeEach(() => { db.devices = [dev]; db.components = []; db.interfaces = []; db.cables = []; db.seen = [] })

describe('disks', () => {
  it('a disk nobody recorded is recorded', async () => {
    const [p] = await propose([seenDisk()], [], [])
    expect(p.apply).toMatchObject({ action: 'create', entity: 'component', data: { deviceId: 1, serial: 'S1', slot: 'bay 0' } })
  })
  it('a bay number is not replaced by a system name', async () => {
    db.components = [disk()]
    expect(await propose([seenDisk({ slot: 'sda' })], [], [])).toEqual([])
  })
  it('a slot a person set stays', async () => {
    db.components = [disk({ slot: 'bay 3', manualFields: ['slot'] })]
    expect(await propose([seenDisk()], [], [])).toEqual([])
  })
  it('a disk that came back is active again, unless a person took it out', async () => {
    db.components = [disk({ status: 'removed' })]
    expect((await propose([seenDisk()], [], []))[0].apply).toMatchObject({ action: 'update', id: 7, data: { status: 'active' } })
    db.components = [disk({ status: 'removed', manualFields: ['status'] })]
    expect(await propose([seenDisk()], [], [])).toEqual([])
  })
  it('a disk is gone only when its machine is still being read', async () => {
    db.components = [disk()]
    expect(await propose([], [], [])).toEqual([])                       // nobody reads the machine
    db.seen = [heard('S2', 0)]
    expect((await propose([], [], []))[0].apply).toMatchObject({ id: 7, data: { status: 'removed' } })
    db.seen = [heard('S2', 0), heard('S1', 2)]
    expect(await propose([], [], [])).toEqual([])                       // seen two days ago: wait
  })
})

describe('cables', () => {
  const sw = { ...dev, id: 2, slug: 'sw', name: 'sw', role: 'switch' }
  const fdb = [{ mac: 'aa', switchKey: 'sw', port: 4, ip: '' }]
  beforeEach(() => { db.devices = [dev, sw]; db.interfaces = [{ id: 10, deviceId: 1, name: 'eno1', mac: 'aa' }, { id: 20, deviceId: 2, name: 'port9', mac: null }] })
  it('what a switch port hears becomes a cable', async () => {
    expect((await propose([], fdb, []))[0].apply).toMatchObject({ action: 'create', entity: 'cable', ensurePort: { deviceId: 2, name: 'eth4' } })
    // a port recorded before under its old name is that port
    db.interfaces.push({ id: 21, deviceId: 2, name: 'port4', mac: null })
    expect((await propose([], fdb, []))[0].apply.ensurePort?.name).toBe('port4')
  })
  it('a cable a person drew is left as it is', async () => {
    db.cables = [{ id: 5, aInterfaceId: 10, bInterfaceId: 20, source: 'manual' }]
    expect(await propose([], fdb, [])).toEqual([])
  })
})

describe('ports of a server', () => {
  const nic = (name: string, mac: string) => ({ mac, name, device: 'r630', source: 'snapshot' })
  const applied = async (nics: ReturnType<typeof nic>[]) => (await propose([], [], nics)).map((p) => [p.apply.id ?? 'new', p.apply.data])
  const iface = (id: number, name: string, mac: string | null, systemName: string | null = null) => ({ id, deviceId: 1, name, mac, systemName, kind: 'ethernet' })
  it('are eth1, eth2 …, with the name the system uses beside', async () => {
    expect(await applied([nic('eno2', 'b'), nic('eno1', 'a')])).toEqual([
      ['new', expect.objectContaining({ name: 'eth2', systemName: 'eno2', mac: 'b' })], ['new', expect.objectContaining({ name: 'eth1', systemName: 'eno1', mac: 'a' })]])
  })
  it('recorded under the system’s name get the standard one once, and then rest', async () => {
    db.interfaces = [iface(1, 'nic0', 'a'), iface(2, 'nic1', 'b')]
    expect(await applied([nic('nic0', 'a'), nic('nic1', 'b')])).toEqual([[1, { systemName: 'nic0', name: 'eth1' }], [2, { systemName: 'nic1', name: 'eth2' }]])
    db.interfaces = [iface(1, 'eth1', 'a', 'nic0'), iface(2, 'nic1', 'b', 'nic1')]     // the second one a person called back
    expect(await applied([nic('nic0', 'a'), nic('nic1', 'b')])).toEqual([])
  })
  it('a name a person gave stays; a system that renames its card is followed', async () => {
    db.interfaces = [iface(1, 'uplink', 'a')]
    expect(await applied([nic('eno1', 'a')])).toEqual([[1, { systemName: 'eno1' }]])
    db.interfaces = [iface(1, 'eth1', 'a', 'eno1')]
    expect(await applied([nic('enp1s0', 'a')])).toEqual([[1, { systemName: 'enp1s0' }]])
    expect(await applied([nic('enp1s0', 'a'), nic('eno1', 'a')])).toEqual([])            // two readers, two names
  })
  it('a system that says eth0 itself is believed, and Wi-Fi keeps its name', async () => {
    expect(await applied([nic('eth0', 'a'), nic('wlp0s20f3', 'w')])).toEqual([['new', expect.objectContaining({ name: 'eth0' })], ['new', expect.objectContaining({ name: 'wlp0s20f3' })]])
    db.interfaces = [iface(1, 'eth0', 'a'), iface(2, 'wlp0s20f3', 'w')]
    expect(await applied([nic('eth0', 'a'), nic('wlp0s20f3', 'w')])).toEqual([])
  })
})
