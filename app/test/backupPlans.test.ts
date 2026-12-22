import { describe, expect, test } from 'vitest'
import { dayIn, slots, validZone } from '@/lib/backupTime'
import { calendarWeeks, levelOf } from '@/lib/backupCalendar'
import { HUB, isOwn, markOf, tooMany, validPlan } from '@/lib/backupPlans'

const utc = (s: string) => Date.parse(s)
const every = [1, 2, 3, 4, 5, 6, 7]

describe('when a plan is due', () => {
  test('by the clock of the one who wrote it', () => {
    const s = { days: every, at: '02:30', tz: 'Europe/Warsaw' }
    expect(slots(s, utc('2026-12-22T10:00:00Z'))).toEqual({ last: utc('2026-12-22T01:30:00Z'), next: utc('2026-12-23T01:30:00Z') })
    // the same half past two in summer is an hour earlier
    expect(slots(s, utc('2026-07-10T10:00:00Z')).last).toBe(utc('2026-07-10T00:30:00Z'))
    // the very minute counts
    expect(slots(s, utc('2026-12-22T01:30:00Z')).last).toBe(utc('2026-12-22T01:30:00Z'))
  })
  test('the night the clock skips half past two and the one that has it twice give one time each', () => {
    const s = { days: every, at: '02:30', tz: 'Europe/Warsaw' }
    const over = (from: string) => { const seen = new Set<number>(); for (let i = 0; i < 48; i++) seen.add(slots(s, utc(from) + i * 1800_000).last); return seen.size }
    expect(over('2026-03-29T00:00:00Z')).toBe(2)
    expect(over('2026-10-25T00:00:00Z')).toBe(2)
  })
  test('only on its days', () => {
    // 2026-12-22 is a Tuesday
    expect(slots({ days: [1], at: '23:00', tz: 'UTC' }, utc('2026-12-22T10:00:00Z'))).toEqual({ last: utc('2026-12-21T23:00:00Z'), next: utc('2026-12-28T23:00:00Z') })
  })
  test('a day is the reader’s', () => {
    expect(dayIn(utc('2026-12-22T23:30:00Z'), 'Europe/Warsaw')).toBe('2026-12-23')
    expect(validZone('Europe/Warsaw')).toBe(true)
    for (const bad of ['', 'Mars/Base', null, 5]) expect(validZone(bad)).toBe(false)
  })
})

describe('the calendar', () => {
  test('53 weeks from a Monday to today', () => {
    const w = calendarWeeks('2026-12-22')
    expect(w).toHaveLength(53)
    expect(w[52]).toEqual(['2026-12-21', '2026-12-22', null, null, null, null, null])
    expect(w[0][0]).toBe('2025-12-22')
  })
  test('any copy is seen, the fullest day is the fullest colour', () => {
    expect([0, 1, 10, 20, 40].map((n) => levelOf(n, 40))).toEqual([0, 1, 1, 2, 4])
    expect(levelOf(1, 1)).toBe(4)
  })
})

describe('what a plan may be and may remove', () => {
  const plan = { kind: 'guests', hostId: HUB, vmids: [], storage: 'nas', mode: 'snapshot', days: every, at: '02:30', tz: 'UTC', keep: 3 }
  test('checked before it is kept', () => {
    expect(validPlan(plan)).toMatchObject({ hostId: null, vmids: [], enabled: true })
    expect(validPlan({ ...plan, kind: 'database', storage: undefined })).toMatchObject({ kind: 'database', hostId: null })
    for (const bad of [{ keep: 0 }, { keep: 1.5 }, { days: [] }, { days: [8] }, { at: '24:00' }, { at: '2:30' }, { tz: 'x' }, { storage: '../x' }, { storage: 'a b' }, { vmids: [1] }, { vmids: undefined }, { mode: 'rm' }, { hostId: '' }, { kind: 'x' }]) expect(validPlan({ ...plan, ...bad }), JSON.stringify(bad)).toBeNull()
  })
  test('only its own copies past the number, never a protected one and never all of them', () => {
    const id = 'cmxyz0000plan01', mark = markOf(id)
    const copies = [
      { ctime: 5, notes: `${mark} web` }, { ctime: 1, notes: `${mark} web` }, { ctime: 4, notes: 'by hand' }, { ctime: 3, notes: `${mark} web`, protected: 1 },
      { ctime: 2, notes: `${mark} web` }, { ctime: 0, notes: '[CMD zzzzzz] web' }, { ctime: 0 },
    ]
    expect(tooMany(copies, id, 2).map((c) => c.ctime)).toEqual([1])
    expect(tooMany(copies, id, 0).map((c) => c.ctime)).toEqual([2, 1])
    expect(isOwn(`${mark} web`)).toBe(true)
    expect(isOwn('CMD web')).toBe(false)
  })
})
