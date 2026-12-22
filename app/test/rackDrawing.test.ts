import { describe, test, expect } from 'vitest'
import { anchorsOf, bayStates, liveOf, livePorts, physicalNic, recordedCards } from '@/lib/rackDrawing'
import type { HostSnapshot } from '@/lib/registry/snapshot'

// The hardware drawing on /infrastructure lights what the agents and the registry know: which socket on the
// chassis a registry interface is, which ports have a link, what stands in each bay, and where a rack is free.

const snap = (interfaces: HostSnapshot['interfaces'], disks: HostSnapshot['disks'] = []): HostSnapshot =>
  ({ capturedAt: '2026-12-21T10:00:00Z', host: { hostname: 'h', device: 'h' }, interfaces, disks })

describe('the ports of a snapshot', () => {
  test('bridges, VLANs, tunnels and Wi-Fi are not sockets on the chassis', () => {
    for (const n of ['vmbr0', 'eno1.20', 'bond0', 'wg0', 'docker0', 'veth12@if3', 'wlp0s20f3', 'lo']) expect(physicalNic(n)).toBe(false)
    for (const n of ['eno1', 'nic0', 'enp3s0f1', 'eth0']) expect(physicalNic(n)).toBe(true)
  })

  test('ports come in name order, numbers counted as numbers, with their link', () => {
    const live = liveOf(snap([
      { name: 'nic10', mac: 'aa:00:00:00:00:10', state: 'down' },
      { name: 'nic2', mac: 'aa:00:00:00:00:02', state: 'UP' },
      { name: 'vmbr0', mac: 'aa:00:00:00:00:02', state: 'up' },
    ]))
    expect(live?.nics).toEqual([{ name: 'nic2', up: true }, { name: 'nic10', up: false }])
    expect(livePorts(live)).toEqual({ 'nic:1': { up: true }, 'nic:2': { up: false } })
  })

  test('no snapshot, nothing known', () => {
    expect(liveOf(undefined)).toBeUndefined()
    expect(livePorts(undefined)).toEqual({})
  })
})

describe('where a registry interface sits on the face', () => {
  const ifc = (id: number, name: string, kind = 'ethernet') => ({ id, deviceId: 1, name, kind })

  test('a switch port by its number, however the maker writes it', () => {
    for (const n of ['25', 'Port 25', '1/0/25', 'ge-0/0/25']) expect(anchorsOf(ifc(1, n), [], 'switch')[0]).toBe('nic:25')
    expect(anchorsOf(ifc(1, '26', 'sfp'), [], 'switch')[0]).toBe('sfp:26')
  })

  test('a server port by its place among the server sockets', () => {
    const all = [ifc(1, 'eno2'), ifc(2, 'eno1'), ifc(3, 'vmbr0'), ifc(4, 'idrac', 'bmc')]
    expect(anchorsOf(all[0], all, 'server')).toEqual(['nic:2'])
    expect(anchorsOf(all[1], all, 'server')).toEqual(['nic:1'])
    expect(anchorsOf(all[3], all, 'server')).toEqual(['bmc', 'mgmt'])
  })

  test('the order the agent reports wins over the registry', () => {
    const live = { nics: [{ name: 'nic0', up: true }, { name: 'nic1', up: false }], disks: [], at: '' }
    expect(anchorsOf(ifc(1, 'nic1'), [ifc(1, 'nic1')], 'server', live)).toEqual(['nic:2'])
  })

  test('an anchor written out is taken as it is', () => {
    expect(anchorsOf(ifc(1, 'nic:3'), [], 'server')).toEqual(['nic:3'])
  })
})

describe('what stands in the bays', () => {
  const live = liveOf(snap([], [
    { name: 'sda', model: 'A', serial: '1', wwn: '', sizeBytes: 2e12, health: 'ok' },
    { name: 'sdb', model: 'B', serial: '2', wwn: '', sizeBytes: 1e12, health: 'fail' },
  ]))

  test('the agent disks fill the bays from the first one', () => {
    const b = bayStates(0, 8, [], live)
    expect(Object.keys(b)).toEqual(['0', '1'])
    expect(b[0].h).toBe('ok')
    expect(b[1].h).toBe('bad')
  })

  test('disks the registry places by bay win', () => {
    const b = bayStates(0, 8, [{ deviceId: 1, kind: 'disk', slot: '5', status: 'active', model: 'X', sizeBytes: null }], live)
    expect(Object.keys(b)).toEqual(['5'])
  })

  test('never more disks than bays', () => {
    expect(Object.keys(bayStates(1, 1, [], live))).toEqual(['1'])
  })
})

describe('cards the registry records in the slots', () => {
  const card = (slot: string | null, model: string, kind = 'card', status = 'active') => ({ deviceId: 1, kind, slot, status, model, sizeBytes: null })
  const sas = ['sas:2', 'sas:1', 'eno1'].map((name, id) => ({ id, deviceId: 1, name, kind: name === 'eno1' ? 'ethernet' : 'sas' }))
  test('a card stands in its slot with the SAS interfaces as its ports', () => {
    expect(recordedCards([card('2', 'LSI 9300-8e')], sas)).toEqual({ 2: { name: 'LSI 9300-8e', sas: ['1', '2'] } })
  })
  test('with two cards the ports belong to neither; removed ones, other parts and cards without a slot are left out', () => {
    expect(recordedCards([card('PCIe 1', 'A'), card('2', 'B'), card('3', 'C', 'card', 'removed'), card('1', 'D', 'disk'), card(null, 'E')], sas))
      .toEqual({ 1: { name: 'A', sas: [] }, 2: { name: 'B', sas: [] } })
  })
})

describe('a model that comes in versions', () => {
  test('every template that takes the model is offered, the first one drawn meanwhile', async () => {
    const { templatesForModel, templateForModel } = await import('@/lib/devices')
    const all = templatesForModel('PowerEdge R630')
    expect(all).toEqual(expect.arrayContaining(['dell-poweredge-r630-8sff', 'dell-poweredge-r630-10sff']))
    expect(templateForModel('PowerEdge R630')).toBe(all[0])
    expect(templatesForModel('PowerEdge R610')).toEqual(['dell-poweredge-r610'])
    expect(templatesForModel('')).toEqual([])
  })
})

describe('fan names from different BMCs', () => {
  test('all come to the module number and rotor', async () => {
    const { fanName } = await import('@/lib/infraSensors')
    expect(fanName('FAN MOD 1A RPM')).toBe('1A')
    expect(fanName('Fan1B')).toBe('1B')
    expect(fanName('Fan 7A')).toBe('7A')
    expect(fanName('System Fan')).toBe('System Fan')
  })
})
