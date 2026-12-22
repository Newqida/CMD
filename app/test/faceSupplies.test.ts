import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test, expect } from 'vitest'
import { supplyOf } from '@/lib/face/supplies'
import type { FaceElement } from '@/lib/face/types'

// A supply drawn from separate parts shows its watts and state only if its parts are known to be that supply.
describe('supplies drawn from separate parts', () => {
  const tile = (x: number): FaceElement => ({ type: 'tile', x, y: 0, w: 20, h: 100 })
  const label = (x: number, name: string): FaceElement => ({ type: 'label', x: x + 1, y: 2, w: 18, h: 20, label: name })
  const inlet = (x: number): FaceElement => ({ type: 'power', x: x + 2, y: 40, w: 6, h: 40 })

  test('the tile, its name and its inlet are one supply; the neighbour is another', () => {
    const a = [tile(0), label(0, 'PSU 1'), inlet(0)], b = [tile(30), label(30, 'PSU 2'), inlet(30)]
    const free = inlet(70)
    const m = supplyOf([...a, ...b, free])
    expect(a.map((e) => m.get(e))).toEqual(['PSU 1', 'PSU 1', 'PSU 1'])
    expect(b.map((e) => m.get(e))).toEqual(['PSU 2', 'PSU 2', 'PSU 2'])
    expect(m.has(free)).toBe(false)
  })
  test('a lone PSU is the first; other tiles are not supplies', () => {
    const lone = [tile(0), label(0, 'PSU')], other = [tile(30), label(30, 'RPS')]
    const m = supplyOf([...lone, ...other])
    expect(m.get(lone[0])).toBe('PSU 1')
    expect(m.size).toBe(2)
  })
  test('in every template a named supply has its tile and one inlet', () => {
    const dir = join(__dirname, '../scripts/device-layouts')
    const bad: string[] = []
    for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      const l = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { front?: FaceElement[]; rear?: FaceElement[] }
      for (const side of [l.front ?? [], l.rear ?? []]) {
        const m = supplyOf(side)
        for (const e of side) if (e.type === 'label' && /^PSU( \d+)?$/.test(e.label ?? '')) {
          const inlets = side.filter((p) => p.type === 'power' && m.get(p) === m.get(e)).length
          if (!m.has(e) || inlets !== 1) bad.push(`${f} ${e.label}: ${inlets}`)
        }
      }
    }
    expect(bad).toEqual([])
  })
})
