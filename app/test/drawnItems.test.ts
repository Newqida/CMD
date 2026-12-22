import { describe, expect, test } from 'vitest'
import { drawnItems } from '@/lib/siteStatus'
import type { InfraMachine } from '@/lib/infraLocations'

const machine = (m: object) => m as unknown as InfraMachine

describe('what Setup says is drawn', () => {
  test('nothing about a machine nobody knows, and never a zero', () => {
    expect(drawnItems(undefined, 'server', 'dell-r610')).toEqual({})
    expect(drawnItems(machine({}), 'server', 'dell-r610')).toEqual({})
  })
  test('a switch says how many of its ports are up, none of them included', () => {
    expect(drawnItems(machine({ live: { nics: [{ up: true }, { up: false }], disks: [] } }), 'switch', '')).toEqual({ ports: 2, portsUp: 1 })
    expect(drawnItems(machine({ live: { nics: [{ up: false }], disks: [] } }), 'switch', '')).toEqual({ ports: 1, portsUp: 0 })
  })
  test('a server read only by its controller counts the bays with a disk in them', () => {
    expect(drawnItems(machine({ hw: { fans: [{}, {}], psus: [{}], bays: [{ disk: {} }, {}] } }), 'server', 'none')).toMatchObject({ disks: 1, fans: 2, psus: 1 })
  })
})
