// A port is lit because the switch says so, in the socket the switch names, and by nothing else.
import { describe, expect, it } from 'vitest'
import { livePorts } from '@/lib/rackDrawing'
import { socketOf, socketsOf, socketStates } from '@/lib/switchFace'
import { TEMPLATES } from '@/lib/devices'
import { normalizeSwitch } from '@/lib/sourceReadings'
import { cutsOff, isLate, validPort } from '@/lib/sourceTasks'
import type { SwitchPort } from '@/lib/sourceStore'

const s = socketsOf(TEMPLATES['hp-procurve-2626'])

describe('the two sockets of one port', () => {
  it('only the one in use is lit', () => {
    const at = socketStates([{ n: 1, port: { up: true } }, { n: 25, port: { up: true, medium: 'rj45' } }, { n: 26, port: { up: true, medium: 'sfp' } }], s)
    expect(at['nic:1']).toEqual({ up: true })
    expect([at['nic:25'].up, at['sfp:25'].up, at['nic:26'].up, at['sfp:26'].up]).toEqual([true, false, false, true])
  })
  it('a switch that does not say which: the copper one', () => {
    expect(socketOf(25, undefined, s)).toBe('nic:25')
  })
  it('a silent switch lights nothing', () => {
    const live = { nics: [{ name: '1', up: true }], disks: [], at: '' }
    expect(livePorts(live, s)['nic:1'].up).toBe(true)
    expect(livePorts(live, s, false)['nic:1'].up).toBeNull()
  })
})

const port: SwitchPort = { index: 3, name: '3', alias: 'Camera', mac: '', type: 6, admin: true, up: true, mbps: 100, in: 0, out: 0, vlan: 1, poe: 'feeding' }

describe('what the switch says of a port', () => {
  it('is kept as far as it makes sense', () => {
    const r = normalizeSwitch({ uptime: 1, vlans: [{ id: 20, name: 'CAMS' }, { id: 5000 }], ports: [
      { index: 1, type: 6, admin: true, up: true, medium: 'sfp', vlan: 20, tagged: [30, 10, 0], poe: 'on', own: true }, { index: 2, type: 6, medium: 'glue', vlan: 0, poe: 'much' }] })!
    expect(r.vlans).toEqual([{ id: 20, name: 'CAMS' }])
    expect(r.ports[0]).toMatchObject({ medium: 'sfp', vlan: 20, tagged: [10, 30], poe: 'on', own: true })
    for (const k of ['medium', 'vlan', 'poe', 'own']) expect(r.ports[1]).not.toHaveProperty(k)
  })
})

describe('what may be asked of a port', () => {
  it('only a real change is asked for', () => {
    expect(validPort({ admin: false, alias: 'Camera', vlan: 20, poe: true }, port)).toEqual({ admin: false, vlan: 20 })
    expect(validPort({ alias: 'Camera' }, port)).toBeNull()
  })
  it('nonsense is refused', () => {
    for (const bad of [{ vlan: 4095 }, { vlan: '20' }, { alias: 'a\nb' }, { alias: 'я'.repeat(33) }, { admin: 1 }]) expect(validPort(bad, port)).toBeNull()
    expect(validPort({ poe: false }, { ...port, poe: undefined })).toBeNull()
    expect(validPort({ admin: false }, undefined)).toBeNull()
  })
  it('the port CMD comes through may be named, not cut', () => {
    const own = { ...port, own: true }
    expect(cutsOff({ alias: 'x' }, own)).toBe(false)
    expect(cutsOff({ vlan: 20 }, own)).toBe(true)
    expect(cutsOff({ admin: false }, port)).toBe(false)
  })
  it('a task nobody took is over', () => {
    const at = new Date(1_000_000)
    expect(isLate({ kind: 'port', state: 'waiting', createdAt: at }, 1_000_000 + 60_000)).toBe(false)
    expect(isLate({ kind: 'port', state: 'waiting', createdAt: at }, 1_000_000 + 4 * 60_000)).toBe(true)
    expect(isLate({ kind: 'port', state: 'done', createdAt: at }, 1_000_000 + 4 * 60_000)).toBe(false)
  })
})
