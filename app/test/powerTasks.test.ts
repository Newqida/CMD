import { describe, test, expect } from 'vitest'
import { confirmPhrase, isPowerAction, mayCarryOutPower, POWER_ACTIONS, TASK_TTL_MS } from '../src/lib/powerTasks'
import { targetLabel } from '../src/lib/powerTargets'

// Power is the one place where CMD's answer to an agent can carry a command, so these cover the rules that
// decide who may ask, who may act, and what the person has to type before anything is written down.

describe('what can be asked of the iron', () => {
  test('only off, restart and on', () => {
    expect([...POWER_ACTIONS]).toEqual(['off', 'restart', 'on'])
    for (const a of POWER_ACTIONS) expect(isPowerAction(a)).toBe(true)
  })

  test('anything else is refused, including the shapes a mistake takes', () => {
    for (const v of ['', 'OFF', 'off ', 'reboot', 'poweroff', 'destroy', null, undefined, 1, {}]) {
      expect(isPowerAction(v)).toBe(false)
    }
  })
})

describe('the phrase a person has to type', () => {
  test('names what happens and where', () => {
    expect(confirmPhrase('off', 'Ostrava')).toBe('POWEROFF Ostrava')
    expect(confirmPhrase('restart', 'Ostrava')).toBe('RESTART Ostrava')
    expect(confirmPhrase('on', 'Ostrava')).toBe('POWERON Ostrava')
  })

  test('two sites never share a phrase', () => {
    // the mistake worth preventing is the right button on the wrong site
    expect(confirmPhrase('off', 'Ostrava')).not.toBe(confirmPhrase('off', 'Brno'))
  })

  test('the site name is kept as it is, spaces and all', () => {
    expect(confirmPhrase('restart', 'ЦОД Север')).toBe('RESTART ЦОД Север')
  })
})

describe('which agent may act on power', () => {
  const granted = { isCollector: true, mayPower: true }

  test('a granted collector with its certificate may', () => {
    expect(mayCarryOutPower(granted, 'cert+token')).toEqual({ ok: true })
  })

  test('the token alone is not enough, however granted the agent is', () => {
    expect(mayCarryOutPower(granted, 'token')).toEqual({ ok: false, reason: 'token-only' })
  })

  test('an agent nobody granted it to may not, certificate or no certificate', () => {
    expect(mayCarryOutPower({ isCollector: true, mayPower: false }, 'cert+token'))
      .toEqual({ ok: false, reason: 'not-granted' })
  })

  test('a plain server may not, even with the grant set by hand in the database', () => {
    expect(mayCarryOutPower({ isCollector: false, mayPower: true }, 'cert+token'))
      .toEqual({ ok: false, reason: 'not-collector' })
  })
})

describe('how long an ask is good for', () => {
  test('minutes, not hours', () => {
    expect(TASK_TTL_MS).toBeGreaterThan(60_000)
    expect(TASK_TTL_MS).toBeLessThanOrEqual(10 * 60_000)
  })
})

describe('the name shown for a machine', () => {
  test('what the box calls itself wins', () => {
    expect(targetLabel({ name: 'srv-01', vendor: 'Dell', model: 'R630', address: '10.0.0.9' })).toBe('srv-01')
  })

  test('without a name, the iron says what it is', () => {
    expect(targetLabel({ name: '', vendor: 'Dell', model: 'R630', address: '10.0.0.9' })).toBe('Dell R630')
  })

  test('a box that said nothing is still addressable', () => {
    expect(targetLabel({ name: '', vendor: '', model: '', address: '10.0.0.9' })).toBe('10.0.0.9')
  })
})
