import { describe, test, expect } from 'vitest'

// Which serials and UUIDs may be used to say "this server is that device". The ones that must be refused
// matter more than the ones that pass: boards ship with "To Be Filled By O.E.M." in the serial field, and a
// hub that matched on it would bind half a rack to one device.
const { usableSerial, usableUuid } = await import('@/lib/agentIdentity')

describe('a serial that identifies iron', () => {
  test('a real serial comes through, compared as iron rather than as text', () => {
    expect(usableSerial(' czj1234567 ')).toBe('CZJ1234567')
    expect(usableSerial('CZJ1234567')).toBe(usableSerial('czj1234567'))
  })

  test('what boards ship with identifies nothing', () => {
    for (const junk of ['', '   ', 'None', 'N/A', 'not specified', 'To Be Filled By O.E.M.',
      'Default string', 'System Serial Number', 'unknown', '0', '0000000', '123456789']) {
      expect(usableSerial(junk), junk).toBeNull()
    }
  })

  test('nothing at all is nothing', () => {
    expect(usableSerial(null)).toBeNull()
    expect(usableSerial(undefined)).toBeNull()
  })
})

describe('an SMBIOS UUID', () => {
  test('a real one comes through upper-cased', () => {
    expect(usableUuid('4c4c4544-0043-4a10-8057-b4c04f335132'))
      .toBe('4C4C4544-0043-4A10-8057-B4C04F335132')
  })

  test('all zeroes is a board with nothing set', () => {
    expect(usableUuid('00000000-0000-0000-0000-000000000000')).toBeNull()
    expect(usableUuid('-----')).toBeNull()
  })

  test('something that is not a UUID is refused rather than stored', () => {
    expect(usableUuid('not a uuid at all')).toBeNull()
    expect(usableUuid('')).toBeNull()
  })
})
