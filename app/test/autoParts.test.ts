// Ports and parts come into Inventory by themselves. What must not happen: a second record for a socket that has one, a
// deleted port coming back, a person's word overwritten.
import { describe, expect, it } from 'vitest'
import { partChanges, partsOf, placeholderFor, portsToAdd, type PartRecord } from '@/lib/registry/autoParts'
import { normalizeSnapshot } from '@/lib/registry/snapshot'

const NONE = new Set<string>()
const names = (d: Parameters<typeof portsToAdd>[0], own: { name: string; kind?: string }[] = [], dropped: ReadonlySet<string> = NONE, reports = false) =>
  portsToAdd(d, own.map((o, i) => ({ id: i, deviceId: d.id, kind: 'ethernet', ...o })), dropped, reports).map((p) => p.name)

describe('ports of a device nobody can ask', () => {
  const router = { id: 6, role: 'router', templateId: 'tp-link-archer-vr2100v' }
  it('are those of its model', () => {
    expect(names(router)).toEqual(['lan1', 'lan2', 'lan3', 'lan4'])
    expect(names(router, [{ name: 'port1' }])).toEqual(['lan2', 'lan3', 'lan4'])
  })
  it('a socket under another name is not recorded twice', () => {
    expect(names(router, [{ name: 'eth1' }])).toEqual(['lan2', 'lan3', 'lan4'])
  })
  it('one a person deleted does not come back', () => {
    expect(names(router, [], new Set(['port3']))).toEqual(['lan1', 'lan2', 'lan4'])
    expect(names(router, [], new Set(['lan3']))).toEqual(['lan1', 'lan2', 'lan4'])
  })
  it('a panel has its back as well', () => {
    const list = names({ id: 7, role: 'patch', templateId: 'generic-patch-panel-24-rj45' }, [{ name: 'port24' }, { name: 'rear24' }])
    expect(list).toHaveLength(46)
    expect(list).toContain('rear23')
  })
  it('a server names its own ports: only the controller is taken from the model', () => {
    const r630 = { id: 5, role: 'server', templateId: 'dell-poweredge-r630-10sff' }
    expect(names(r630, [], NONE, true)).toEqual(['iDRAC'])
    expect(names(r630)).toEqual(['eth1', 'eth2', 'eth3', 'eth4', 'iDRAC'])
  })
  it('an unknown model gives nothing', () => {
    expect(names({ id: 1, role: 'switch', templateId: null })).toEqual([])
  })
})

describe('an agent on a server recorded by its model', () => {
  const own = [{ id: 11, deviceId: 5, name: 'Gb1', kind: 'ethernet', mac: null }, { id: 12, deviceId: 5, name: 'Gb2', kind: 'ethernet', mac: 'aa' }]
  it('its first port is the first socket, with its cable', () => {
    expect(placeholderFor('eno1', ['eno2', 'eno1'], own, 'Gb')).toBe(11)
    expect(placeholderFor('eno1', ['eno1'], [{ ...own[0], name: 'eth1' }], 'Gb')).toBe(11)
    expect(placeholderFor('eno2', ['eno2', 'eno1'], own, 'Gb')).toBeNull()      // has a MAC: it is somebody
    expect(placeholderFor('eno9', ['eno1'], own, 'Gb')).toBeNull()
  })
})

const cpu = { kind: 'cpu' as const, slot: 'CPU1', manufacturer: 'Intel', model: 'Xeon', serial: null, sizeBytes: null }
const psu = { kind: 'psu' as const, slot: 'PSU1', manufacturer: 'DELL', model: '750 W', serial: 'CN1', sizeBytes: null }
const rec = (more: Partial<PartRecord>): PartRecord => ({ id: 1, deviceId: 5, kind: 'psu', slot: 'PSU1', model: '750 W', serial: 'CN1', status: 'active', manualFields: [], ...more })

describe('parts', () => {
  it('are written down once', () => {
    expect(partChanges(5, [cpu, psu], [rec({})])).toEqual([expect.objectContaining({ data: { deviceId: 5, ...cpu, status: 'active' } })])
    expect(partChanges(5, [psu], [rec({})])).toEqual([])
  })
  it('another supply in the same place is another serial', () => {
    expect(partChanges(5, [{ ...psu, serial: 'CN2' }], [rec({})])[0]).toMatchObject({ id: 1, data: { serial: 'CN2' } })
  })
  it('a person’s word stays', () => {
    expect(partChanges(5, [psu], [rec({ model: 'mine', manualFields: ['model'] })])).toEqual([])
  })
  it('what is gone is marked, but only when the machine still tells of that kind', () => {
    const second = rec({ id: 2, slot: 'PSU2', serial: 'CN9' })
    expect(partChanges(5, [psu], [rec({}), second])).toEqual([expect.objectContaining({ id: 2, data: { status: 'removed' } })])
    expect(partChanges(5, [cpu], [second]).filter((c) => c.id)).toEqual([])
    expect(partChanges(5, [psu], [rec({}), { ...second, manualFields: ['slot'] }])).toEqual([])
  })
  it('a card a person wrote down by its slot number is the card in that slot', () => {
    const card = { kind: 'card' as const, slot: 'PCIe 2', manufacturer: null, model: 'SAS9300-8e', serial: null, sizeBytes: null }
    expect(partChanges(5, [card], [rec({ kind: 'card', slot: '2', model: 'SAS9300-8e', serial: null })])).toEqual([])
  })
  it('two supplies a board calls by one name are two, and the one recorded first keeps its record', () => {
    const psus = [1, 2].map((n) => ({ kind: 'psu', slot: 'PWR SPLY,750W,RDNT,LTON', model: '0W8R3CA00 750 W', serial: `CN${n}` }))
    const seen = partsOf(normalizeSnapshot({ version: 5, capturedAt: '2026-12-22T10:00:00Z', host: { hostname: 'r630' }, interfaces: [], disks: [], parts: psus })!)
    expect(seen.map((p) => [p.slot, p.serial])).toEqual([['PSU1', 'CN1'], ['PSU2', 'CN2']])
    expect(seen[0].model).toBe('PWR SPLY,750W,RDNT,LTON 0W8R3CA00 750 W')
    const changes = partChanges(5, seen, [rec({ slot: 'PWR SPLY,750W,RDNT,LTON', model: '0W8R3CA00 750 W' })])
    expect(changes.map((c) => [c.id, c.data.slot])).toEqual([[1, 'PSU1'], [undefined, 'PSU2']])
  })
  it('a snapshot tells of parts and cards, a virtual machine of none', () => {
    const body = { version: 5, capturedAt: '2026-12-22T10:00:00Z', host: { hostname: 'r630' }, interfaces: [], disks: [],
      parts: [{ kind: 'ram', slot: 'A1', model: 'DDR4', sizeBytes: 2 ** 34 }, { kind: 'soul', slot: 'x' }, { kind: 'cpu' }],
      slots: [{ number: 2, name: 'PCIe Slot 2', inUse: true, card: { name: 'X540', class: 'ethernet' } }] }
    expect(partsOf(normalizeSnapshot(body)!)).toEqual([expect.objectContaining({ kind: 'ram', slot: 'A1', sizeBytes: 2 ** 34 }), expect.objectContaining({ kind: 'nic', slot: 'PCIe 2', model: 'X540' })])
    expect(partsOf(normalizeSnapshot({ ...body, host: { hostname: 'vm', virt: 'kvm' } })!)).toEqual([])
  })
})
