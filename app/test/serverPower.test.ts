// The controller kept in reserve, and a server turned on by itself: when, and above all when not.
import { describe, expect, it } from 'vitest'
import { AUTO_AFTER_MS, AUTO_EVERY_MS, mayRest, shouldTurnOn } from '@/lib/serverPower'

const now = 10_000_000_000, ago = (ms: number) => new Date(now - ms)

describe('a controller in reserve', () => {
  const net = { address: '203.0.113.7:48443', fansOn: false, hostId: 'h' }
  it('rests while the server tells the same from inside', () => {
    expect(mayRest(net, [{ hostId: 'h', lastOkAt: ago(20_000) }], now)).toBe(true)
  })
  it('is read in full once the server falls silent, or when it is the only teller', () => {
    expect(mayRest(net, [{ hostId: 'h', lastOkAt: ago(10 * 60_000) }], now)).toBe(false)
    expect(mayRest(net, [{ hostId: 'other', lastOkAt: ago(1000) }], now)).toBe(false)
    expect(mayRest(net, [], now)).toBe(false)
  })
  it('does not rest while the fans are held through it', () => {
    expect(mayRest({ ...net, fansOn: true }, [{ hostId: 'h', lastOkAt: ago(1000) }], now)).toBe(false)
  })
})

describe('turned on by itself', () => {
  const s = { autoOn: true, power: false as boolean | null, checkedAt: now, silentSince: now - AUTO_AFTER_MS - 1 }
  it('when it is wanted, the server is silent and the controller says it is off', () => {
    expect(shouldTurnOn(s, null, now)).toBe(true)
  })
  it('not without being told to, not when it is on or nobody knows, not at once', () => {
    expect(shouldTurnOn({ ...s, autoOn: false }, null, now)).toBe(false)
    expect(shouldTurnOn({ ...s, power: true }, null, now)).toBe(false)
    expect(shouldTurnOn({ ...s, power: null }, null, now)).toBe(false)
    expect(shouldTurnOn({ ...s, silentSince: now - 60_000 }, null, now)).toBe(false)
    expect(shouldTurnOn({ ...s, checkedAt: now - 60 * 60_000 }, null, now)).toBe(false)
  })
  it('not when somebody turned it off here, and not over and over', () => {
    expect(shouldTurnOn(s, { action: 'off', at: now - 5 * AUTO_EVERY_MS, state: 'done' }, now)).toBe(false)
    expect(shouldTurnOn(s, { action: 'on', at: now - AUTO_EVERY_MS / 2, state: 'done' }, now)).toBe(false)
    expect(shouldTurnOn(s, { action: 'on', at: now - AUTO_EVERY_MS * 2, state: 'done' }, now)).toBe(true)
  })
})
