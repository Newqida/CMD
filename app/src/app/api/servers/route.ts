import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { listServers } from '@/lib/agentServers'

// GET /api/servers — the servers that report through an agent, grouped by location, with their current
// figures. Anyone who may look at the site may see this; renaming and moving need an admin (PATCH /api/agents).
export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return NextResponse.json({ locations: await listServers() })
}
