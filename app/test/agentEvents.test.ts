import { describe, test, expect } from 'vitest'

// What the hub accepts from an agent's event batch. The agent is trusted to have noticed the right things;
// it is not trusted to send well-formed anything, and a batch that is half broken must still deliver its
// readable half — with the loss stated, not swallowed.
const { normalizeEvents, MAX_BATCH } = await import('@/lib/agentEvents')

const now = () => new Date().toISOString()

describe('reading a batch', () => {
  test('a plain event comes through whole', () => {
    const { events, dropped } = normalizeEvents({
      events: [{ at: now(), kind: 'disk-gone', severity: 'bad', subject: 'sdb', detail: { serial: 'S2' } }],
    })
    expect(dropped).toBe(0)
    expect(events[0]).toMatchObject({ kind: 'disk-gone', severity: 'bad', subject: 'sdb', detail: { serial: 'S2' } })
    expect(events[0].at).toBeInstanceOf(Date)
  })

  test('a kind this hub has never heard of is kept, not dropped', () => {
    // an agent newer than its hub must not be silenced; the page shows the kind by its own name
    const { events } = normalizeEvents({ events: [{ at: now(), kind: 'psu-gone', subject: 'PSU 2' }] })
    expect(events).toHaveLength(1)
    expect(events[0].kind).toBe('psu-gone')
  })

  test('a severity that is not one of ours becomes information', () => {
    const { events } = normalizeEvents({ events: [{ at: now(), kind: 'disk-new', severity: 'CRITICAL!!', subject: 'sdc' }] })
    expect(events[0].severity).toBe('info')
  })

  test('without a kind, a subject or a moment there is nothing to store', () => {
    const { events, dropped } = normalizeEvents({
      events: [
        { at: now(), subject: 'sdb' },
        { at: now(), kind: 'disk-gone' },
        { kind: 'disk-gone', subject: 'sdb' },
        { at: now(), kind: '   ', subject: 'sdb' },
      ],
    })
    expect(events).toHaveLength(0)
    expect(dropped).toBe(4)
  })

  test('a clock from next year is not stored as fact', () => {
    const future = new Date(Date.now() + 40 * 24 * 3600_000).toISOString()
    const ancient = new Date(Date.now() - 400 * 24 * 3600_000).toISOString()
    const { events, dropped } = normalizeEvents({
      events: [
        { at: future, kind: 'disk-gone', subject: 'sdb' },
        { at: ancient, kind: 'disk-gone', subject: 'sdc' },
      ],
    })
    expect(events).toHaveLength(0)
    expect(dropped).toBe(2)
  })

  test('a clock an hour out is believed — that is ordinary drift', () => {
    const soon = new Date(Date.now() + 10 * 60_000).toISOString()
    const { events } = normalizeEvents({ events: [{ at: soon, kind: 'link-up', subject: 'eth0' }] })
    expect(events).toHaveLength(1)
  })

  test('the particulars are flat strings; anything nested is left out', () => {
    const { events } = normalizeEvents({
      events: [{ at: now(), kind: 'disk-health', subject: 'sda', detail: { from: 'ok', to: 'fail', size: 4000, ok: true, nested: { a: 1 }, list: [1, 2] } }],
    })
    expect(events[0].detail).toEqual({ from: 'ok', to: 'fail', size: '4000', ok: 'true' })
  })

  test('an oversized batch is taken as far as it goes and says what was left', () => {
    const many = Array.from({ length: MAX_BATCH + 25 }, (_, i) => ({ at: now(), kind: 'disk-gone', subject: `sd${i}` }))
    const { events, dropped } = normalizeEvents({ events: many })
    expect(events).toHaveLength(MAX_BATCH)
    expect(dropped).toBe(25)
  })

  test('something that is not a batch at all is no batch', () => {
    expect(normalizeEvents(null)).toEqual({ events: [], dropped: 0 })
    expect(normalizeEvents({ events: 'disk-gone' })).toEqual({ events: [], dropped: 0 })
    expect(normalizeEvents({})).toEqual({ events: [], dropped: 0 })
  })

  test('a subject longer than a name could be is cut, not refused', () => {
    const { events } = normalizeEvents({ events: [{ at: now(), kind: 'disk-gone', subject: 'x'.repeat(500) }] })
    expect(events[0].subject.length).toBe(120)
  })
})
