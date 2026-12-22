import { describe, expect, test } from 'vitest'
import { bayStates, disksByBay, liveOf } from '@/lib/rackDrawing'
import { normalizeSnapshot, type HostSnapshot } from '@/lib/registry/snapshot'
import type { SmartDisk } from '@/lib/collect/collectors/monitoring'
import { deviceOfShelf, diskPlaces, ownDisks, placeDisks, shelvesOf } from '@/lib/shelves'
import { bmcMetrics, exposition, normalizeBmc } from '@/lib/sourceReadings'
import { netOf } from '@/lib/fleetGuests'
import { validSource } from '@/lib/sources'

// A disk is drawn in the box it stands in. The operating system of a PowerEdge R610 lists the nine disks of a D3710
// shelf as its own, and its own two, behind the RAID controller, not at all.

const disk = (name: string, serial: string) => ({ name, model: `M-${serial}`, serial, wwn: '', sizeBytes: 5e11, health: 'ok' })
const bays = (n: number, full: Record<number, string>) => Array.from({ length: n }, (_, at) => ({ at, present: at in full, ...(full[at] ? { disk: full[at] } : {}) }))
const r610 = normalizeSnapshot({
  version: 5, capturedAt: '2026-12-21T10:00:00Z', host: { hostname: 'pve1' }, system: { vendor: 'Dell Inc.', model: 'PowerEdge R610', kind: 'rack' },
  interfaces: [], disks: [disk('sdb', 'S1'), disk('sdj', 'S2'), disk('sdk', 'S2')],
  enclosures: [
    { id: '', vendor: 'DP', model: 'BACKPLANE', bays: bays(6, { 2: '', 3: '' }) },
    { id: '5001438000000080', vendor: 'HPE', model: 'D3710', bays: bays(25, { 0: 'sdb', 10: 'sdj' }) },
  ],
}) as HostSnapshot

describe('disks by the box they stand in', () => {
  test('a stored snapshot keeps the boxes', () => {
    expect(normalizeSnapshot(JSON.parse(JSON.stringify(r610)))?.enclosures).toEqual(r610.enclosures)
  })

  test('the shelf has its disks, the server only its own, and a second path to a disk is not a second disk', () => {
    const [shelf, ...more] = shelvesOf(r610)
    expect(more).toEqual([])
    expect(shelf).toMatchObject({ slug: 'shelf-5001438000000080', templateId: 'hpe-d3710' })
    expect(shelf.disks.map((d) => [d.serial, d.at])).toEqual([['S1', 0], ['S2', 10]])
    expect(ownDisks(r610).map((d) => [d.at, d.hidden])).toEqual([[2, true], [3, true]])
    expect([...diskPlaces(r610, 'dell-poweredge-r610')]).toEqual([['S1', 'D3710 · 1'], ['S2', 'D3710 · 11']])
    expect(Object.keys(bayStates(0, 6, [], liveOf(r610)))).toEqual(['2', '3'])
  })

  test('the table of disks names the two in the server too, though nobody can read them', () => {
    const row = (device: string, serial: string) => ({ device, serial, host: 'pve1', role: '', model: `M-${serial}`, smartOk: true }) as SmartDisk
    const say = (list: SmartDisk[]) => list.map((d) => [d.serial, d.place, d.raid, d.hidden, d.role])
    const raid = { name: 'PERC 6/i', system: true }
    expect(say(placeDisks([row('sdb', 'S1')], r610, 'dell-poweredge-r610', raid))).toEqual([
      ['S1', 'D3710 · 1', undefined, undefined, ''], ['', 'R610 · 2', 'PERC 6/i', true, 'system'], ['', 'R610 · 3', 'PERC 6/i', true, 'system'],
    ])
    // an agent on the server reaches them through the controller: the same two bays, now with their disks
    expect(say(placeDisks([row('bus_0_megaraid_disk_02', 'K'), row('bus_0_megaraid_disk_03', 'X')], r610, 'dell-poweredge-r610', raid))).toEqual([
      ['K', 'R610 · 2', 'PERC 6/i', undefined, ''], ['X', 'R610 · 3', 'PERC 6/i', undefined, ''],
    ])
  })

  test('without the boxes everything stays with the server, in the order it is listed', () => {
    const plain = { ...r610, enclosures: undefined }
    expect(shelvesOf(plain)).toEqual([])
    expect([...disksByBay(liveOf(plain)?.disks ?? [], 2)].map(([i, d]) => [i, d.serial])).toEqual([[0, 'S1'], [1, 'S2']])
  })

  test('a chassis with an expander on its backplane is not a shelf', () => {
    for (const [vendor, model] of [['DP', 'BP13G+EXP'], ['SMC', 'SC826-P'], ['LSI', 'SAS3x28']]) {
      const s = { disks: [disk('sda', 'A')], enclosures: [{ id: '5000000000000001', vendor, model, bays: bays(8, { 4: 'sda' }) }] }
      expect(shelvesOf(s)).toEqual([])
      expect(ownDisks(s)[0].at).toBe(4)
    }
  })

  test('a shelf typed into Inventory by hand is recognised by its model, unless there are two alike', () => {
    const shelves = shelvesOf(r610)
    const mine = { slug: 'my-shelf', role: 'storage', model: 'StorageWorks D3710', templateId: null }
    expect(deviceOfShelf(shelves[0], shelves, [mine])).toBe(mine)
    expect(deviceOfShelf(shelves[0], shelves, [mine, { ...mine, slug: 'other' }])).toBeUndefined()
    expect(deviceOfShelf(shelves[0], [...shelves, { ...shelves[0], id: 'ff' }], [mine])).toBeUndefined()
  })
})

describe('a management controller', () => {
  test('its sensors get the names every page already reads; what is no sensor is dropped', () => {
    const b = normalizeBmc({ via: 'ipmi', power: true, sensors: [
      { id: 48, name: 'FAN MOD 1A RPM', type: 'fan', value: 8400, state: 0 }, { id: 1, name: 'x', type: 'door', value: 1 }, { id: 2, name: 'Ambient Temp', type: 'temp', value: 22, state: 7 },
    ] })
    expect(b?.sensors).toHaveLength(2)
    expect(exposition(bmcMetrics(b as NonNullable<typeof b>), { cmd_host: 'pve1' }, 5).split('\n')).toEqual([
      'ipmi_chassis_power_state{cmd_host="pve1"} 1 5',
      'ipmi_fan_speed_rpm{id="48",name="FAN MOD 1A RPM",cmd_host="pve1"} 8400 5', 'ipmi_fan_speed_state{id="48",name="FAN MOD 1A RPM",cmd_host="pve1"} 0 5',
      'ipmi_temperature_celsius{id="2",name="Ambient Temp",cmd_host="pve1"} 22 5', 'ipmi_temperature_state{id="2",name="Ambient Temp",cmd_host="pve1"} 0 5',
    ])
    expect(normalizeBmc({ via: 'ipmi' })).toBeNull()
  })

  test('it has to be told which server it sits in', () => {
    const body = { kind: 'bmc', address: '10.0.0.11', username: 'reader', password: 'p' }
    expect(validSource(body)).toEqual({ problem: 'host' })
    expect(validSource({ ...body, hostId: 'a1' })).toMatchObject({ kind: 'bmc', hostId: 'a1' })
  })
})

test('a guest\'s VLAN and address come out of its configuration', () => {
  expect(netOf({ net0: 'name=eth0,bridge=vmbr0,hwaddr=02:00:00:00:00:01,ip=10.0.0.5/24,tag=20,type=veth' })).toEqual({ vlan: 20, ip: '10.0.0.5' })
  expect(netOf({ net0: 'virtio=02:00:00:00:00:02,bridge=vmbr0', ipconfig0: 'ip=10.0.0.6/24,gw=10.0.0.1' })).toEqual({ vlan: null, ip: '10.0.0.6' })
  expect(netOf(null)).toEqual({ vlan: null, ip: null })
})
