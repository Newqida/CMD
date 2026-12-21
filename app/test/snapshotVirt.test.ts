import { describe, test, expect } from 'vitest'
import { normalizeSnapshot } from '@/lib/registry/snapshot'

// A container sees its host's /sys. An agent put into a small container on an R610 came up in Inventory as a
// second R610 with all of its drives; what a part of a machine says about iron must not be believed.
const iron = { vendor: 'Dell Inc.', model: 'PowerEdge R610', serial: 'ABC1234', uuid: '4c4c4544-0043-4a10-8057-b4c04f335132', kind: 'rack' }
const disk = { name: 'sda', model: 'ST9500325AS', serial: 'S1', wwn: '', sizeBytes: 5e11 }
const snap = (host: object, system: object, mac: string) => normalizeSnapshot({
  version: 5, capturedAt: '2026-12-21T15:00:00Z', agent: { version: '0.2.0' },
  host: { hostname: 'box', device: '', os: 'Debian', ...host }, system, interfaces: [{ name: 'eth0', mac, state: 'up' }], disks: [disk],
})

describe('what a host runs in', () => {
  test('a container keeps nothing of the iron it sees', () => {
    const s = snap({ virt: 'lxc' }, iron, 'aa:bb:cc:00:00:01')
    expect(s?.host.virt).toBe('lxc')
    expect(s?.system).toBeUndefined()
    expect(s?.disks).toEqual([])
    expect(s?.interfaces).toHaveLength(1)
  })

  test('an agent too old to say it is known by the MAC Proxmox gives its guests', () => {
    const s = snap({}, iron, 'BC:24:11:C5:C2:DF')
    expect(s?.host.virt).toBe('lxc')
    expect(s?.system).toBeUndefined()
  })

  test('a virtual machine has a chassis of its own and keeps it, marked', () => {
    const s = snap({}, { vendor: 'QEMU', model: 'Standard PC', serial: '', uuid: iron.uuid }, 'bc:24:11:00:00:02')
    expect(s?.host.virt).toBe('vm')
    expect(s?.system?.vendor).toBe('QEMU')
    expect(s?.disks).toHaveLength(1)
  })

  test('real iron is left as it was, also when read back from disk', () => {
    const s = snap({}, iron, '00:26:b9:00:00:03')
    expect(s?.host.virt).toBeUndefined()
    expect(s?.system?.serial).toBe('ABC1234')
    expect(normalizeSnapshot(JSON.parse(JSON.stringify(s)))?.disks).toHaveLength(1)
    const ct = snap({ virt: 'docker' }, iron, 'aa:bb:cc:00:00:01')
    expect(normalizeSnapshot(JSON.parse(JSON.stringify(ct)))?.host.virt).toBe('docker')
  })
})
