import { describe, expect, it } from 'vitest'
import { freeSlot, inUnit, mountable, quarters, takenBy, type Standing } from '@/lib/registry/rackSpace'
import { portsOf, TEMPLATES } from '@/lib/devices'

const d = (id: number, templateId: string | null, positionU: number | null, more: Partial<Standing> = {}): Standing =>
  ({ id, name: `d${id}`, templateId, positionU, rackSlot: null, face: null, rackId: 1, ...more })
const mini = 'generic-mini-pc-quarter', router = 'tp-link-archer-vr2100v'

describe('places in a rack', () => {
  it('two devices never share a unit', () => {
    const all = [d(1, 'dell-poweredge-r720', 4)]                    // 2U: U4 and U5
    expect(takenBy(all, d(2, null, null), 5)?.id).toBe(1)
    expect(takenBy(all, d(2, null, null), 6)).toBeNull()
    expect(freeSlot(all, d(2, 'dell-poweredge-r720', null), 3, 22)).toBeNull()
  })
  it('a device does not stand in its own way', () => {
    const one = d(1, 'dell-poweredge-r720', 4)
    expect(takenBy([one], one, 5)).toBeNull()
  })
  it('narrow boxes share a shelf until it is full', () => {
    const all: Standing[] = []
    for (let i = 0; i < 4; i++) {
      const slot = freeSlot(all, d(10 + i, mini, null), 3, 22)
      expect(slot).toBe(i)
      all.push(d(10 + i, mini, 3, { rackSlot: slot }))
    }
    expect(freeSlot(all, d(20, mini, null), 3, 22)).toBeNull()
    expect(inUnit(all, 3)).toHaveLength(4)
  })
  it('a home router takes only its own width of the shelf', () => {
    expect(quarters({ templateId: router })).toBe(2)
    expect(freeSlot([d(1, router, 3, { rackSlot: 0 })], d(2, router, null), 3, 22)).toBe(2)
  })
  it('a switch at the front and a panel at the back share a unit', () => {
    const all = [d(1, 'hp-procurve-2626', 7, { face: 'front' })]
    expect(takenBy(all, d(2, 'hp-procurve-2650', null, { face: 'rear' }), 7)).toBeNull()
    expect(takenBy(all, d(2, 'hp-procurve-2650', null), 7)?.id).toBe(1)
  })
  it('nothing goes above the top of the rack, a tower goes nowhere', () => {
    expect(freeSlot([], d(1, 'dell-poweredge-r720', null), 22, 22)).toBeNull()
    expect(mountable('generic-tower-pc')).toBe(false)
    expect(mountable('dell-poweredge-r720')).toBe(true)
  })
})

describe('ports of a model', () => {
  it('a patch panel has a back for every front', () => {
    const names = portsOf(TEMPLATES['generic-patch-panel-24-rj45']).map((p) => p.name)
    expect(names).toHaveLength(48)
    expect(names).toContain('port24')
    expect(names).toContain('rear24')
  })
  it('combo ports are named once', () => {
    const names = portsOf(TEMPLATES['hp-procurve-2626']).map((p) => p.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
