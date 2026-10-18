// A ZeroTier Central member becomes the row of the VPN tab: online by its last contact, version and
// physical address cleaned up, the unset version of a never-connected member hidden.
import { it, expect } from 'vitest'
import { toMember } from '@/modules/zerotier/collect'

const now = 1_800_000_000_000

it('maps a Central member to a VPN row', () => {
  const m = toMember({ nodeId: '0123456789', name: 'gw', lastSeen: now - 60_000, clientVersion: '1.16.2', physicalAddress: '203.0.113.7/9993', config: { authorized: true, ipAssignments: ['198.51.100.10'] } }, now)
  expect(m).toMatchObject({ addr: '0123456789', online: true, version: 'v1.16.2', physicalIp: '203.0.113.7', ips: ['198.51.100.10'], authorized: true })
})

it('marks an old or never-seen member offline', () => {
  expect(toMember({ nodeId: 'x', lastSeen: now - 3600_000, config: {} }, now)).toMatchObject({ online: false, authorized: false })
  expect(toMember({ nodeId: 'y', clientVersion: '-1.-1.-1' }, now)).toMatchObject({ online: false, lastSeen: null, version: null })
})
