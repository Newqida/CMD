// The names of ports: one standard, the number printed at the socket, and no port recorded or drawn twice because of it.
import { describe, expect, it } from 'vitest'
import { TEMPLATES } from '@/lib/devices'
import { modelPorts, portName, renames } from '@/lib/portNames'
import { anchorsOf } from '@/lib/rackDrawing'

const names = (id: string) => modelPorts(TEMPLATES[id]).map((p) => p.name)

describe('names of ports', () => {
  it('a router has a WAN and its LANs, as printed on it', () => {
    expect(names('generic-home-router-4-lan-wan')).toEqual(['lan1', 'lan2', 'lan3', 'lan4', 'wan'])
    expect(names('tp-link-archer-vr2100v')).toEqual(['lan1', 'lan2', 'lan3', 'lan4'])
    expect(names('ubiquiti-unifi-security-gateway')).toEqual(['wan', 'lan1', 'lan2'])
    expect(names('mikrotik-hap-ax2')).toEqual(['wan', 'lan2', 'lan3', 'lan4', 'lan5'])
  })
  it('a switch counts eth1 …, a panel keeps its front and back', () => {
    expect(names('hp-procurve-2626').slice(-2)).toEqual(['eth25', 'eth26'])
    expect(names('generic-patch-panel-24-rj45')).toContain('rear24')
    expect(portName(undefined, 7)).toBe('eth7')
  })
  it('no model has two ports under one name', () => {
    for (const [id, t] of Object.entries(TEMPLATES)) { const l = modelPorts(t).map((p) => p.name); expect(new Set(l).size, id).toBe(l.length) }
  })
  it('a name leads to its socket on the drawing', () => {
    const at = (tpl: string, name: string) => anchorsOf({ id: 1, deviceId: 1, name, kind: 'ethernet' }, [], 'router', undefined, TEMPLATES[tpl])[0]
    expect(at('generic-home-router-4-lan-wan', 'wan')).toBe('nic:5')
    expect(at('ubiquiti-unifi-security-gateway', 'lan1')).toBe('nic:2')
    expect(at('ubiquiti-unifi-security-gateway', 'port2')).toBe('nic:2')
    const own = [{ id: 1, deviceId: 1, name: 'eth2', systemName: 'nic1', kind: 'ethernet' }, { id: 2, deviceId: 1, name: 'eth1', systemName: 'nic0', kind: 'ethernet' }]
    expect(anchorsOf(own[0], own, 'server', { nics: [{ name: 'nic0', up: true }, { name: 'nic1', up: true }], disks: [], at: '' })).toEqual(['nic:2'])
    expect(anchorsOf(own[0], own, 'server')).toEqual(['nic:2'])
  })
})

describe('old records', () => {
  const own = (...n: string[]) => n.map((name, i) => ({ id: i + 1, name, mac: null }))
  it('are renamed, unless the name is taken or a person’s', () => {
    expect(renames('router', TEMPLATES['generic-home-router-4-lan-wan'], own('port1', 'port5', 'Uplink'))).toEqual([{ id: 1, name: 'lan1' }, { id: 2, name: 'wan' }])
    expect(renames('switch', undefined, own('port3', 'port4', 'eth4'))).toEqual([{ id: 1, name: 'eth3' }])
    expect(renames('server', TEMPLATES['dell-poweredge-r630-10sff'], own('Gb1', 'iDRAC'))).toEqual([{ id: 1, name: 'eth1' }])
    expect(renames('patch', TEMPLATES['generic-patch-panel-24-rj45'], own('port1', 'rear1'))).toEqual([])
  })
})
