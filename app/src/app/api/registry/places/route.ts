import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { infraLocations } from '@/lib/infraLocations'
import { failure } from '../http'

// GET /api/registry/places — every place with its racks and what stands there: registry devices and the
// machines agents report from it (viewer; only the sites this user may see). Drawn by Inventory's place panel.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error, session } = await requireRole('viewer')
  if (error) return error
  try {
    const access = await accessOf(session.user.id)
    return NextResponse.json(await infraLocations((siteId) => canSeeSite(access, siteId)))
  } catch (err) { return failure(err) }
}
