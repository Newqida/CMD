// Who may administer sites, connections and grants.
//
// A role of `admin` is not enough on its own once access is limited. An admin who was given one site is an
// admin *of that site*: they may run it, and they must not be able to reach the others, hand themselves more,
// or learn that the others exist. So the three things that would let them do exactly that — creating and
// deleting sites, reading or changing other sites' connections, and editing anyone's grants — are kept for an
// admin with no limits of their own.

import { NextResponse } from 'next/server'
import { accessOf, canControlSite, canSeeSite, type Access } from './access'

export interface AdminScope { access: Access; userId: string }

/** The access of the signed-in admin, for the checks below. */
export async function adminScope(userId: string): Promise<AdminScope> {
  return { access: await accessOf(userId), userId }
}

const FORBIDDEN = { error: 'not allowed here' }

/** Only an admin nobody has limited: creating sites, editing grants, anything installation-wide. */
export function requireUnlimited(scope: AdminScope): NextResponse | null {
  return scope.access.unrestricted ? null : NextResponse.json(FORBIDDEN, { status: 403 })
}

/** An admin limited to some sites may still run the ones they were given control of. */
export function requireSiteControl(scope: AdminScope, siteId: number | null): NextResponse | null {
  return canControlSite(scope.access, siteId) ? null : NextResponse.json(FORBIDDEN, { status: 403 })
}

export function requireSiteSight(scope: AdminScope, siteId: number | null): NextResponse | null {
  return canSeeSite(scope.access, siteId) ? null : NextResponse.json(FORBIDDEN, { status: 403 })
}
