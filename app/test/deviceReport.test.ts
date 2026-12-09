import { describe, test, expect } from 'vitest'
import { normalizeDevices } from '@/lib/registry/deviceReport'

// A device report arrives from a collector at a site, which means it arrives over the network from software
// that may be older than this hub. What survives normalising is what the registry is allowed to believe.
describe('what a collector may say about a box', () => {
  test('a device is kept when it can be addressed', () => {
    const got = normalizeDevices([
      { kind: 'switch', address: '10.0.0.2', name: 'sw-core', vendor: 'Cisco', model: 'C2960', serial: 'FOC1', firmware: '15.0', description: 'Cisco IOS' },
    ])
    expect(got).toEqual([
      { kind: 'switch', address: '10.0.0.2', name: 'sw-core', vendor: 'Cisco', model: 'C2960', serial: 'FOC1', firmware: '15.0', description: 'Cisco IOS' },
    ])
  })

  test('a device with no address is dropped: there would be nothing to recognise it by', () => {
    expect(normalizeDevices([{ kind: 'ups', name: 'somewhere' }])).toEqual([])
  })

  test('a kind nobody knows becomes "other" instead of being believed', () => {
    const got = normalizeDevices([{ kind: 'nuclear-reactor', address: '10.0.0.3' }])
    expect(got?.[0].kind).toBe('other')
  })

  test('everything but the address may be missing', () => {
    expect(normalizeDevices([{ address: '10.0.0.4' }])).toEqual([
      { kind: 'other', address: '10.0.0.4', name: '', vendor: '', model: '', serial: '', firmware: '', description: '' },
    ])
  })

  test('a body that is not a list is refused, not read as an empty one', () => {
    expect(normalizeDevices({ address: '10.0.0.5' })).toBeNull()
    expect(normalizeDevices(null)).toBeNull()
    expect(normalizeDevices([])).toEqual([])
  })

  test('a report that tries to be enormous is cut, and long fields with it', () => {
    const many = Array.from({ length: 400 }, (_, i) => ({ address: `10.0.0.${i}` }))
    expect(normalizeDevices(many)?.length).toBe(256)
    const long = normalizeDevices([{ address: 'a'.repeat(400), description: 'd'.repeat(1000) }])
    expect(long?.[0].address.length).toBe(120)
    expect(long?.[0].description.length).toBe(300)
  })
})
