import { describe, expect, test } from 'vitest'
import { fanState, fanWish, normalizeFans, validFans } from '@/lib/fanControl'
import type { FanReport } from '@/lib/sourceStore'

const at = new Date(1_000_000), now = at.getTime()
const row = (more = {}) => ({ status: 'ok', fansOn: true, fansPercent: 40, fansSetAt: at, ...more })
const told = (state: FanReport['state'], percent = 0, floor = false): FanReport => ({ state, percent, floor, detail: '' })

describe('fan speed through a management controller', () => {
  test('only the switch and a speed from 20 to 100 can be asked for', () => {
    expect(validFans({ on: false, percent: 5 })).toEqual({ on: false, percent: 0 })
    expect(validFans({ on: true, percent: 0 })).toEqual({ on: true, percent: 0 })
    expect(validFans({ on: true, percent: 100 })).toEqual({ on: true, percent: 100 })
    for (const bad of [null, {}, { on: true }, { on: true, percent: 19 }, { on: true, percent: 101 }, { on: true, percent: 33.3 }, { on: true, percent: '40' }, { on: 1, percent: 40 }]) expect(validFans(bad)).toBeNull()
  })

  test('the collector hears nothing while the switch is off, except to let go of what it holds', () => {
    expect(fanWish(row({ fansOn: false }), undefined)).toBeUndefined()
    expect(fanWish(row({ fansOn: false }), told('auto'))).toBeUndefined()
    expect(fanWish(row({ fansOn: false }), told('manual', 40))).toEqual({ percent: 0, set: now, held: true })
    expect(fanWish(row(), told('auto'))).toEqual({ percent: 40, set: now, held: false })
  })

  test('the card says what is so, not what was asked', () => {
    const say = (s: object, last: FanReport | undefined, after: number) => fanState(row(s), last, now + after).state
    expect(say({ fansOn: false }, told('manual', 40), 0)).toBe('off')
    expect(say({}, undefined, 5_000)).toBe('waiting')
    expect(say({}, undefined, 60_000)).toBe('old')
    expect(say({}, told('auto'), 5_000)).toBe('waiting')
    expect(say({}, told('manual', 40), 5_000)).toBe('manual')
    expect(say({}, told('hot'), 5_000)).toBe('hot')
    expect(say({ status: 'no-answer' }, told('manual', 40), 60_000)).toBe('silent')
  })

  test('what a collector says is checked', () => {
    expect(normalizeFans({ state: 'manual', percent: 40, floor: true, detail: 'x'.repeat(900) })).toEqual({ state: 'manual', percent: 40, floor: true, detail: 'x'.repeat(200) })
    expect(normalizeFans({ state: 'manual', percent: 4000 })?.percent).toBe(0)
    expect(normalizeFans({ state: 'whatever' })).toBeUndefined()
  })
})
