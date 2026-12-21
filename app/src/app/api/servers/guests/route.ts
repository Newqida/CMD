import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { fleetGuests } from '@/lib/fleetGuests'

// GET /api/servers/guests — the containers and VMs of every server this person may see, server by server.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const access = await accessOf(session.user?.id ?? '')
  return NextResponse.json({ hosts: await fleetGuests((siteId) => canSeeSite(access, siteId)) }, { headers: { 'Cache-Control': 'no-store' } })
}
