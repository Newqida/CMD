import { describe, expect, it } from 'vitest'
import { across, freeSlot, GAP_MM, inUnit, leftOf, mountable, snap, takenBy, widthOf, type Standing } from '@/lib/registry/rackSpace'
import { TEMPLATES } from '@/lib/devices'
import { modelPorts } from '@/lib/portNames'

const d = (id: number, templateId: string | null, positionU: number | null, more: Partial<Standing> = {}): Standing =>
  ({ id, name: `d${id}`, templateId, positionU, rackMm: null, face: null, rackId: 1, ...more })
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
  it('narrow boxes share a shelf, with room between them', () => {
    const all: Standing[] = []
    for (let i = 0; i < 3; i++) {
      const left = freeSlot(all, d(10 + i, mini, null), 3, 22) as number
      expect(left).not.toBeNull()
      expect(takenBy(all, d(10 + i, mini, null), 3, left)).toBeNull()
      all.push(d(10 + i, mini, 3, { rackMm: left }))
    }
    expect(all.map(leftOf)).toEqual([0, 110 + GAP_MM, 2 * (110 + GAP_MM)])
  })
  it('four of them stood side by side before places were measured: they still do', () => {
    const all = [0, 110, 220, 330].map((mm, i) => d(10 + i, mini, 3, { rackMm: mm }))
    for (const x of all) expect(takenBy(all, x, 3)).toBeNull()
    expect(freeSlot(all, d(20, mini, null), 3, 22)).toBeNull()
    expect(inUnit(all, 3)).toHaveLength(4)
  })
  it('a home router takes only its own width of the shelf', () => {
    expect(widthOf({ templateId: router })).toBe(229)
    expect(freeSlot([d(1, router, 3, { rackMm: 0 })], d(2, mini, null), 3, 22)).toBe(229 + GAP_MM)
    expect(freeSlot([d(1, router, 3, { rackMm: 0 })], d(2, router, null), 3, 22)).toBeNull()
  })
  it('a box let go near a neighbour stands beside it, with room for a hand', () => {
    const all = [d(1, router, 3, { rackMm: 0 })], box = d(2, mini, null)
    expect(snap(all, box, 3, 236)).toBe(229 + GAP_MM)
    expect(snap(all, box, 3, 284)).toBe(280)
    expect(snap(all, box, 3, 900)).toBe(330)
  })
  it('is seen mirrored from the back, its frame a little wider than itself', () => {
    const box = d(2, mini, 3, { rackMm: 0 })
    expect(across(box, 'front')).toEqual({ left: '0%', width: '25%' })
    expect(across(box, 'rear')).toEqual({ left: '75%', width: '25%' })
    expect(across({ ...box, rackMm: 110 }, 'front', 110, 11)).toEqual({ left: '22.5%', width: '30%' })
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
    const names = modelPorts(TEMPLATES['generic-patch-panel-24-rj45']).map((p) => p.name)
    expect(names).toHaveLength(48)
    expect(names).toContain('port24')
    expect(names).toContain('rear24')
  })
  it('combo ports are named once', () => {
    const names = modelPorts(TEMPLATES['hp-procurve-2626']).map((p) => p.name)
    expect(new Set(names).size).toBe(names.length)
  })
})
