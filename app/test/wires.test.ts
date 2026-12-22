import { describe, expect, test } from 'vitest'
import { liveOf } from '@/lib/rackDrawing'
import { normalizeSnapshot, type HostSnapshot } from '@/lib/registry/snapshot'
import { placeCards, shelfInlets, shelfWires, switchWires } from '@/lib/wires'
import { shelvesOf } from '@/lib/shelves'
import { TEMPLATES } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'

// The cards and the cables on Infrastructure come from the machines: a SAS card with a shelf on two cables, and a
// switch that hears a server on one of its ports.

const HBA = '0000:05:00.0'
const snap = normalizeSnapshot({
  version: 5, capturedAt: '2026-12-22T10:00:00Z', host: { hostname: 'pve1' }, system: { vendor: 'Dell Inc.', model: 'PowerEdge R610', kind: 'rack' },
  interfaces: [{ name: 'eno1', mac: 'AA:00:00:00:00:01', state: 'up' }, { name: 'eno2', mac: 'aa:00:00:00:00:02', state: 'down' }], disks: [],
  enclosures: [{ id: '50014380413d8180', vendor: 'HPE', model: 'D3710', bays: [{ at: 0, present: false }], paths: [{ bus: HBA, port: 2 }, { bus: HBA, port: 1 }, { bus: 'x', port: 1 }] }],
  slots: [{ number: 0, name: '', inUse: true, bus: HBA, card: { name: 'Broadcom SAS9300-8e', class: 'sas', ports: [{ name: 'sas:1', up: true }, { name: 'sas:2', up: true }] } }],
}) as HostSnapshot

describe('cards in the slots', () => {
  test('a stored snapshot keeps the card, its bus and the paths of the shelf', () => {
    const again = normalizeSnapshot(JSON.parse(JSON.stringify(snap)))
    expect(again?.enclosures?.[0].paths).toEqual([{ bus: HBA, port: 2 }, { bus: HBA, port: 1 }])
    expect(again?.slots?.[0].card?.bus).toBe(HBA)
  })

  test('without a slot number the card takes a free slot and says so', () => {
    expect(placeCards(liveOf(snap), {}, [1, 2])).toEqual({ 1: { name: 'Broadcom SAS9300-8e', bus: HBA, guessed: true, ports: [{ name: '1', kind: 'sas', up: true }, { name: '2', kind: 'sas', up: true }] } })
  })

  test('the slot a person recorded wins, and the card is not drawn twice', () => {
    const cards = placeCards(liveOf(snap), { 2: { name: 'LSI 9300-8e', sas: ['1', '2'] } }, [1, 2])
    expect(Object.keys(cards)).toEqual(['2'])
    expect(cards[2]).toMatchObject({ name: 'LSI 9300-8e', bus: HBA, guessed: false })
  })

  test('two SAS cards keep their sockets apart; a RAID controller of unknown place is not put into a slot', () => {
    const sas = (bus: string) => ({ name: 'SAS9300-8e', class: 'sas', bus, ports: [{ name: 'sas:1', up: false }] })
    const cards = placeCards({ cards: { 1: sas('a'), 2: sas('b') }, loose: [{ name: 'PERC H730', class: 'raid', ports: [] }] }, {}, [1, 2, 3])
    expect([cards[1].ports[0].name, cards[2].ports[0].name, cards[3]]).toEqual(['1', '2.1', undefined])
  })
})

describe('cables', () => {
  test('two cables to a shelf go into its two modules', () => {
    const rear = faceLayout(TEMPLATES['hpe-d3710'])?.rear ?? []
    expect(shelfInlets(rear)).toEqual(['I/O A:DP-1', 'I/O B:DP-1'])
    const wires = shelfWires(shelvesOf(snap)[0].paths, { key: 's', name: 'D3710', rear })
    expect(wires.map((w) => [w.card?.port, w.toAnchors[0]])).toEqual([[1, 'I/O A:DP-1'], [2, 'I/O B:DP-1']])
  })

  test('a switch port that hears one of our machines has it on it; one that hears two is an uplink', () => {
    const other = { ...snap, interfaces: [{ name: 'eno1', mac: 'bb:00:00:00:00:01', state: 'up' }] }
    const ports = [{ macs: [] }, { macs: ['aa:00:00:00:00:02', 'bc:24:11:00:00:01'] }, { macs: ['aa:00:00:00:00:01', 'bb:00:00:00:00:01'] }]
    expect(switchWires({ key: 'sw', name: 'SW', ports }, [{ key: 'a', snap }, { key: 'b', snap: other }]))
      .toEqual([{ from: 'a', wire: expect.objectContaining({ anchor: 'nic:2', to: 'sw', toAnchors: ['nic:2', 'sfp:2'] }) }])
  })
})
