import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { listAgentsForSettings } from '@/lib/agents'

// GET /api/agents — enrolled servers: version, when each was last seen, whether it is revoked. Admin.
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error
  return NextResponse.json({ agents: await listAgentsForSettings() })
}
