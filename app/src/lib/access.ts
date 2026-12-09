// What one person may see and do, finer than their role.
//
// The rule is deliberately simple, because access that nobody can predict is access nobody checks:
//   * a person with no rows in `user_access` is unrestricted — their role alone decides, which is how every
//     single-site installation already works and keeps working;
//   * one row or more turns it into an allow list: only what is listed is visible at all;
//   * a row says `control` separately, so "may look at this site but may not touch it" is one row, not a role.
// Rows beat the role, on purpose: a new admin can be given a site to run and nothing else.

import { prisma } from './prisma'

export interface Access {
  /** nobody has limited this person: the role decides everything */
  unrestricted: boolean
  /** sites granted whole — every device in them is included */
  wholeSites: Set<number>
  /** devices granted one by one */
  devices: Set<number>
  /** sites whose every device this person may act on */
  controlSites: Set<number>
  controlDevices: Set<number>
  /** every site the person may open at all: granted whole, or holding a device they were granted */
  visibleSites: Set<number>
}

export const UNRESTRICTED: Access = {
  unrestricted: true,
  wholeSites: new Set(), devices: new Set(), controlSites: new Set(), controlDevices: new Set(), visibleSites: new Set(),
}

export interface AccessRow { siteId: number | null; deviceId: number | null; control: boolean }

/** Pure, so the rules are covered by tests without a database. */
export function buildAccess(rows: AccessRow[]): Access {
  if (rows.length === 0) return UNRESTRICTED
  const a: Access = {
    unrestricted: false,
    wholeSites: new Set(), devices: new Set(), controlSites: new Set(), controlDevices: new Set(), visibleSites: new Set(),
  }
  for (const r of rows) {
    if (r.deviceId !== null) {
      a.devices.add(r.deviceId)
      if (r.control) a.controlDevices.add(r.deviceId)
      // the site is remembered only so the person can reach the device through it, not as a grant of the site
      if (r.siteId !== null) a.visibleSites.add(r.siteId)
      continue
    }
    if (r.siteId !== null) {
      a.wholeSites.add(r.siteId)
      a.visibleSites.add(r.siteId)
      if (r.control) a.controlSites.add(r.siteId)
    }
  }
  return a
}

export async function accessOf(userId: string): Promise<Access> {
  const rows = await prisma.userAccess.findMany({
    where: { userId }, select: { siteId: true, deviceId: true, control: true },
  })
  return buildAccess(rows)
}

export function canSeeSite(a: Access, siteId: number | null): boolean {
  if (a.unrestricted) return true
  // something that belongs to no site is visible only to people with no limits: it cannot be granted
  return siteId !== null && a.visibleSites.has(siteId)
}

export function canSeeDevice(a: Access, d: { id: number; siteId: number | null }): boolean {
  if (a.unrestricted) return true
  return a.devices.has(d.id) || (d.siteId !== null && a.wholeSites.has(d.siteId))
}

export function canControlDevice(a: Access, d: { id: number; siteId: number | null }): boolean {
  if (a.unrestricted) return true
  return a.controlDevices.has(d.id) || (d.siteId !== null && a.controlSites.has(d.siteId))
}

export function canControlSite(a: Access, siteId: number | null): boolean {
  return a.unrestricted || (siteId !== null && a.controlSites.has(siteId))
}
