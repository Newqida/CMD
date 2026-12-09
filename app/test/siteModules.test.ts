import { describe, test, expect } from 'vitest'
import { moduleEnabled, OFF_BY_DEFAULT, MODULES } from '@/lib/modules'
import { serverLabel } from '@/lib/agents'

describe('site modules', () => {
  test('watching is on when the site says nothing', () => {
    expect(moduleEnabled(undefined, 'ipmi')).toBe(true)
    expect(moduleEnabled({}, 'smart')).toBe(true)
  })

  test('acting on a machine is off until the site asks for it', () => {
    // scripts, terminal, firewall and security run commands or show other people's secrets:
    // a fresh install watches and nothing more
    for (const m of ['scripts', 'terminal', 'firewall', 'security']) {
      expect(moduleEnabled(undefined, m)).toBe(false)
      expect(moduleEnabled({}, m)).toBe(false)
      expect(moduleEnabled({ [m]: true }, m)).toBe(true)
    }
  })

  test('an explicit false switches off even what is on by default', () => {
    expect(moduleEnabled({ ipmi: false }, 'ipmi')).toBe(false)
  })

  test('every module that is off by default is a real module', () => {
    for (const m of OFF_BY_DEFAULT) expect(MODULES).toContain(m as (typeof MODULES)[number])
  })
})

describe('what a server is called', () => {
  test('the name people gave it wins', () => {
    expect(serverLabel({ name: 'Dell R630 Ostrava', hostname: 'workstation' })).toBe('Dell R630 Ostrava')
  })

  test('no name, or only spaces, leaves the hostname', () => {
    expect(serverLabel({ name: null, hostname: 'workstation' })).toBe('workstation')
    expect(serverLabel({ name: '   ', hostname: 'workstation' })).toBe('workstation')
    expect(serverLabel({ hostname: 'workstation' })).toBe('workstation')
  })
})
