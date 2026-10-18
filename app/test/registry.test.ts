// Equipment registry: field validation (create vs edit), and the CSV export that must not turn names into formulas.
import { describe, it, expect } from 'vitest'
import { parseFields } from '@/lib/registry/fields'
import { devicesCsv } from '@/lib/registry/csv'

describe('registry fields', () => {
  it('creates a device with defaults and normalized values', () => {
    const r = parseFields('device', { name: ' R610 ', slug: 'r610', tags: 'storage, , net', rackId: 2, positionU: 10 }, false)
    expect(r.data).toMatchObject({ name: 'R610', slug: 'r610', role: 'other', status: 'active', monitored: false, tags: ['storage', 'net'], rackId: 2, positionU: 10, face: null })
  })

  it('refuses bad input with the field name', () => {
    expect(parseFields('device', { name: 'x' }, false).error).toMatch(/slug is required/)
    expect(parseFields('device', { name: 'x', slug: 'Bad Slug' }, false).error).toMatch(/slug/)
    expect(parseFields('device', { name: 'x', slug: 'x', role: 'toaster' }, false).error).toMatch(/role must be one of/)
    expect(parseFields('device', { name: 'x', slug: 'x', positionU: 1.5 }, false).error).toMatch(/positionU/)
    expect(parseFields('rack', { name: 'A', locationId: 'one' }, false).error).toMatch(/locationId must be an id/)
    expect(parseFields('interface', { deviceId: 1, name: 'eth0', mac: 'nope' }, false).error).toMatch(/mac/)
    expect(parseFields('interface', { deviceId: 1, name: 'eth0', ips: ['10.0.0.1/24', 'x.y'] }, false).error).toMatch(/ips/)
    expect(parseFields('device', { name: 'x', slug: 'x', metrics: [1] }, false).error).toMatch(/metrics must be an object/)
  })

  it('normalizes a MAC and keeps IP prefixes', () => {
    expect(parseFields('interface', { deviceId: 1, name: 'eth0', mac: 'AA-BB-CC-DD-EE-FF', ips: '192.0.2.8/24, fe80::1' }, false).data)
      .toMatchObject({ mac: 'aa:bb:cc:dd:ee:ff', ips: ['192.0.2.8/24', 'fe80::1'] })
  })

  it('on edit returns only the fields sent, and can clear optional ones', () => {
    expect(parseFields('device', { serial: '', notes: 'n' }, true).data).toEqual({ serial: null, notes: 'n' })
    expect(parseFields('device', { name: '' }, true).error).toMatch(/name is required/)
  })
})

describe('registry CSV export', () => {
  const base = { slug: 'a', role: 'server', status: 'active', manufacturer: null, model: null, serial: null, assetTag: null, positionU: null, face: null, monitored: true, tags: [], notes: null, location: null, rack: null, interfaces: [] }
  it('quotes commas and quotes, neutralizes formulas', () => {
    const csv = devicesCsv([{ ...base, name: '=HYPERLINK("x")', notes: 'a, "b"' }])
    const row = csv.split('\r\n')[1]
    expect(row).toContain(`"'=HYPERLINK(""x"")"`)
    expect(row).toContain('"a, ""b"""')
  })
})

describe('registry CSV import parser', () => {
  it('reads what the export writes, quotes and the formula guard included', async () => {
    const { parseCsv } = await import('@/lib/registry/importCsv')
    const base = { slug: 'a', role: 'server', status: 'active', manufacturer: null, model: null, serial: null, assetTag: null, positionU: 3, face: null, monitored: true, tags: ['x'], location: { name: 'Room' }, rack: null, interfaces: [] }
    const rows = parseCsv(devicesCsv([{ ...base, name: '=1+1', notes: 'line1\nline2, "q"' }]))
    expect(rows).toHaveLength(2)
    expect(rows[1][1]).toBe('=1+1')
    expect(rows[1][rows[0].indexOf('notes')]).toBe('line1\nline2, "q"')
    expect(rows[1][rows[0].indexOf('location')]).toBe('Room')
  })
})

describe('registry as the site description', () => {
  it('once the registry has monitored devices, they are the rack diagram and the device list', async () => {
    const g = globalThis as unknown as { __cmdRegistrySite?: unknown; __cmdSiteVersion?: number }
    g.__cmdRegistrySite = {
      rack: [{ device: 'r610', template: 'dell-poweredge-r610' }],
      devices: [{ id: 'switch', kind: 'switch', name: 'SW' }, { id: 'r610', kind: 'server', name: 'R610', macs: ['aa:aa:aa:aa:aa:01', 'aa:aa:aa:aa:aa:02'] }],
    }
    g.__cmdSiteVersion = (g.__cmdSiteVersion ?? 0) + 1
    const { loadInventory } = await import('@/lib/inventory')
    const inv = loadInventory()
    expect(inv.rack.map((r) => r.device)).toEqual(['r610'])
    expect(inv.devices.map((d) => d.id)).toEqual(expect.arrayContaining(['switch', 'r610']))
    g.__cmdRegistrySite = null
  })
})
