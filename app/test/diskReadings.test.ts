import { afterEach, describe, expect, test, vi } from 'vitest'
import { diskMetrics, normalizeDisks, sameSerial } from '@/lib/diskReadings'
import { exposition } from '@/lib/sourceReadings'
import { normalizeSnapshot, withBmcDisks, type HostSnapshot } from '@/lib/registry/snapshot'
import { ownDisks, placeDisks } from '@/lib/shelves'
import type { SmartDisk } from '@/lib/collect/collectors/monitoring'

const query = vi.fn()
vi.mock('@/lib/collect/prom', () => ({ query: (q: string) => query(q), scalar: vi.fn(), lokiQuery: vi.fn(), writeMetrics: vi.fn() }))
afterEach(() => query.mockReset())

const read = (more: object) => normalizeDisks([{ name: 'raid0-bay2', serial: 'S0K0AAAA', model: 'ST300MM0006', raid: 'PERC H730 Mini', bay: 2, health: 'ok', ...more }])

describe('disks behind a RAID controller', () => {
  test('what is no figure is left out, and what has no serial is no disk', () => {
    expect(normalizeDisks([{ name: 'x' }, null, 'y'])).toEqual([])
    expect(read({ tempC: 0, hours: -1, lifeLeft: 300, bay: 2.5, health: 'great' })[0]).toMatchObject({ tempC: null, hours: null, lifeLeft: null, bay: null, health: null })
  })

  test('a serial cut short is the same serial; a short one has to match whole', () => {
    expect(sameSerial('S0K0AAAA', 's0k0aaaa0000K123')).toBe(true)
    expect(sameSerial('S0K0', 'S0K0AAAA')).toBe(false)
    expect(sameSerial('', '')).toBe(false)
  })

  test('stored under the names of smartctl_exporter; a state nobody told is not stored as good', () => {
    const text = exposition(diskMetrics(read({ tempC: 33, hours: 10, health: null, reallocated: 0 })), { cmd_host: 'srv' }, 1)
    expect(text).toContain('smartctl_device{device="raid0-bay2",model_name="ST300MM0006",serial_number="S0K0AAAA",protocol="",raid="PERC H730 Mini",bay="2",cmd_host="srv"} 1 1')
    expect(text).toContain('smartctl_device_temperature{device="raid0-bay2",temperature_type="current",cmd_host="srv"} 33 1')
    expect(text).toContain('smartctl_device_power_on_seconds{device="raid0-bay2",cmd_host="srv"} 36000 1')
    expect(text).not.toContain('smart_status')
  })

  test('one disk read three ways is one row: each figure from the best way that has it', async () => {
    const m = (device: string, serial: string, more = {}) => ({ device, serial_number: serial, model_name: 'M', cmd_host: 'srv', ...more })
    query.mockImplementation(async (q: string) => {
      if (q === 'smartctl_device') return [
        { metric: m('bmc-s0k0aaaa', 'S0K0AAAA', { raid: 'PERC H730', bay: '2' }), value: [0, '1'] },
        { metric: m('bus_0_megaraid_disk_02', 'S0K0AAAA0000K1'), value: [0, '1'] },
        { metric: m('sda', 'PLAIN-HBA-DISK'), value: [0, '1'] },
        { metric: m('bmc-plainhbadisk', 'PLAIN-HBA-DISK', { raid: 'HBA330 Mini', bay: '5' }), value: [0, '1'] },
      ]
      if (q.startsWith('smartctl_device_temperature')) return [{ metric: m('bmc-s0k0aaaa', ''), value: [0, '31'] }]
      if (q === 'smartctl_device_warning') return [{ metric: m('bmc-plainhbadisk', ''), value: [0, '1'] }]
      if (q === 'smartctl_device_smart_status') return [{ metric: m('bus_0_megaraid_disk_02', ''), value: [0, '0'] }]
      return []
    })
    const { collectSmart } = await import('@/lib/collect/collectors/monitoring')
    const { disks } = await collectSmart({ host: 'srv', layout: null })
    expect(disks).toHaveLength(2)
    expect(disks.find((d) => d.device === 'bus_0_megaraid_disk_02')).toMatchObject({ raid: 'PERC H730', bay: 2, tempC: 31, smartOk: false })
    // a disk the system sees itself is not "behind" its HBA, but its bay is worth knowing
    const plain = disks.find((d) => d.device === 'sda')
    expect(plain).toMatchObject({ bay: 5, unknown: true, warn: true })
    expect(disks.find((d) => d.device === 'bus_0_megaraid_disk_02')?.warn).toBeUndefined()
    expect(plain?.raid).toBeUndefined()
  })

  test('the snapshot takes what the management controller knows, and the drawing puts it in its bay', () => {
    const snap = normalizeSnapshot({
      version: 5, capturedAt: '2026-12-22T10:00:00Z', host: { hostname: 'srv' }, system: { vendor: 'Dell Inc.', model: 'PowerEdge R610' }, interfaces: [],
      disks: [{ name: 'sda', model: 'PERC 6/i', serial: 'VOLUME1' }],
      enclosures: [{ id: '', vendor: 'DP', model: 'BACKPLANE', bays: [2, 3].map((at) => ({ at, present: true })) }],
    }) as HostSnapshot
    const full = withBmcDisks(snap, read({}))
    expect(ownDisks(full).map((d) => [d.serial, d.at, d.hidden])).toEqual([['VOLUME1', undefined, undefined], ['S0K0AAAA', 2, undefined], ['', 3, true]])
    const row = { device: 'raid0-bay2', serial: 'S0K0AAAA', host: 'srv', role: '', model: 'ST300MM0006', raid: 'PERC 6/i', bay: 2, smartOk: true } as SmartDisk
    expect(placeDisks([row], full, 'dell-poweredge-r610', { name: 'PERC 6/i', system: true }).map((d) => [d.serial, d.place, d.raid, d.role, d.hidden])).toEqual([
      ['S0K0AAAA', '2', 'PERC 6/i', 'system', undefined], ['', '3', 'PERC 6/i', 'system', true],
    ])
    expect(withBmcDisks({ ...snap, host: { ...snap.host, virt: 'lxc' } }, read({})).disks).toHaveLength(1)
  })
})
