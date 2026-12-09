import { describe, test, expect } from 'vitest'
import { buildAccess, canSeeSite, canSeeDevice, canControlDevice, canControlSite } from '@/lib/access'

const dev = (id: number, siteId: number | null) => ({ id, siteId })

describe('who may see and do what', () => {
  test('nobody limited: the role alone decides', () => {
    const a = buildAccess([])
    expect(a.unrestricted).toBe(true)
    expect(canSeeSite(a, 1)).toBe(true)
    expect(canSeeDevice(a, dev(5, 2))).toBe(true)
    expect(canControlDevice(a, dev(5, 2))).toBe(true)
    expect(canSeeSite(a, null)).toBe(true)
  })

  test('one site granted whole: its devices come with it, another site does not', () => {
    const a = buildAccess([{ siteId: 1, deviceId: null, control: true }])
    expect(canSeeSite(a, 1)).toBe(true)
    expect(canSeeSite(a, 2)).toBe(false)
    expect(canSeeDevice(a, dev(7, 1))).toBe(true)
    expect(canSeeDevice(a, dev(8, 2))).toBe(false)
    expect(canControlDevice(a, dev(7, 1))).toBe(true)
  })

  test('a site to look at but not to touch', () => {
    const a = buildAccess([{ siteId: 1, deviceId: null, control: false }])
    expect(canSeeDevice(a, dev(7, 1))).toBe(true)
    expect(canControlDevice(a, dev(7, 1))).toBe(false)
    expect(canControlSite(a, 1)).toBe(false)
  })

  test('one device of a site: the site opens, its other devices do not', () => {
    const a = buildAccess([{ siteId: 3, deviceId: 42, control: true }])
    expect(canSeeSite(a, 3)).toBe(true)
    expect(canSeeDevice(a, dev(42, 3))).toBe(true)
    expect(canSeeDevice(a, dev(43, 3))).toBe(false)
    expect(canControlDevice(a, dev(42, 3))).toBe(true)
    expect(canControlDevice(a, dev(43, 3))).toBe(false)
    // the site was never granted as a whole, so controlling it as a whole is not implied
    expect(canControlSite(a, 3)).toBe(false)
  })

  test('a limited person never reaches what belongs to no site', () => {
    const a = buildAccess([{ siteId: 1, deviceId: null, control: true }])
    expect(canSeeSite(a, null)).toBe(false)
    expect(canSeeDevice(a, dev(9, null))).toBe(false)
    expect(canControlDevice(a, dev(9, null))).toBe(false)
  })

  test('grants add up: one site whole, one device elsewhere', () => {
    const a = buildAccess([
      { siteId: 1, deviceId: null, control: false },
      { siteId: 2, deviceId: 50, control: true },
    ])
    expect(canSeeDevice(a, dev(11, 1))).toBe(true)
    expect(canControlDevice(a, dev(11, 1))).toBe(false)
    expect(canSeeDevice(a, dev(50, 2))).toBe(true)
    expect(canControlDevice(a, dev(50, 2))).toBe(true)
    expect(canSeeDevice(a, dev(51, 2))).toBe(false)
  })
})

// The administration checks: a role of admin stops being enough once that admin is limited themselves.
import { requireUnlimited, requireSiteControl, requireSiteSight } from '@/lib/accessAdmin'

describe('an admin who is limited themselves', () => {
  const limited = { access: buildAccess([{ siteId: 1, deviceId: null, control: true }]), userId: 'u1' }
  const unlimited = { access: buildAccess([]), userId: 'u2' }

  test('may not do what is installation-wide', () => {
    expect(requireUnlimited(unlimited)).toBeNull()
    expect(requireUnlimited(limited)?.status).toBe(403)
  })

  test('may run the site they control, and not another', () => {
    expect(requireSiteControl(limited, 1)).toBeNull()
    expect(requireSiteControl(limited, 2)?.status).toBe(403)
    expect(requireSiteControl(unlimited, 2)).toBeNull()
  })

  test('cannot even look at a site nobody gave them', () => {
    expect(requireSiteSight(limited, 1)).toBeNull()
    expect(requireSiteSight(limited, 99)?.status).toBe(403)
  })
})
