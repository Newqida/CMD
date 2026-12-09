import { describe, test, expect } from 'vitest'
import { moduleEnabled, OFF_BY_DEFAULT, MODULES } from '@/lib/modules'
import { serverLabel } from '@/lib/agents'
import { matchTemplate } from '@/lib/registry/matchTemplate'
import { diskKey, hostOf } from '@/lib/collect/collectors/monitoring'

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

describe('a drawing template for a discovered device', () => {
  test('the vendor as the firmware writes it still matches the template', () => {
    // dmidecode says "Dell Inc."; the template says "Dell"
    const m = matchTemplate('Dell Inc.', 'PowerEdge R630')
    expect(m?.id).toMatch(/^dell-poweredge-r630/)
  })

  test('a model with several bay variants is not called an exact match', () => {
    expect(matchTemplate('Dell Inc.', 'PowerEdge R630')?.exact).toBe(false)
  })

  test('nothing fitting means nothing is chosen', () => {
    expect(matchTemplate('Supermicro', 'X11SSH-F')).toBeNull()
    expect(matchTemplate('Dell Inc.', '')).toBeNull()
    expect(matchTemplate(null, null)).toBeNull()
  })
})

describe('one disk is a machine plus a device', () => {
  test('the same /dev/sda on two servers is two disks', () => {
    // a server that pushes through the agent is told apart by cmd_host, a scraped target by instance
    const a = diskKey({ cmd_host: 'r630', device: '/dev/sda' })
    const b = diskKey({ cmd_host: 'laptop', device: '/dev/sda' })
    expect(a).not.toBe(b)
  })

  test('a host that labels itself only with instance still counts', () => {
    expect(hostOf({ instance: '10.0.0.5:9100' })).toBe('10.0.0.5:9100')
    expect(hostOf({ cmd_host: 'r630', instance: '127.0.0.1:9100' })).toBe('r630')
    expect(hostOf({})).toBe('')
  })
})
