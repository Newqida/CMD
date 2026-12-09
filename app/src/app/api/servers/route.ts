import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { listServerSites } from '@/lib/agentServers'

// GET /api/servers — the servers that report through an agent, as site → locations → servers, with their
// current figures. A person limited to some sites sees only those; renaming and moving need an admin
// (PATCH /api/agents/<id>).
export const dynamic = 'force-dynamic'

export async function GET() {
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const access = await accessOf(session.user?.id ?? '')
  const sites = await listServerSites((siteId) => canSeeSite(access, siteId))
  return NextResponse.json({ sites })
}
