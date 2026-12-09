import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getServer } from '@/lib/agentServers'

// GET /api/servers/<id> — one server: what it is, what it reports now and its last 24 hours.
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const { id } = await params
  const server = await getServer(id)
  if (!server) return NextResponse.json({ error: 'not found' }, { status: 404 })
  return NextResponse.json(server)
}
