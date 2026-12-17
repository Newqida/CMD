import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { callerIp } from '@/lib/agents'
import { authenticateAgent } from '@/lib/agentAuth'
import { savePlatform, validPlatform } from '@/lib/pveRemote'

// POST /api/agent/platform — an agent on a Proxmox host hands over what the hub needs to read that Proxmox
// and start or stop its guests through the tunnel (agent/platform.go). Only on the client certificate: a
// token for somebody's hypervisor is not taken on a bearer token alone.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-platform', ip: callerIp(req.headers), reason: auth.reason }, 'platform hand-over refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (auth.how !== 'cert+token') {
    logger.warn({ audit: 'agent-platform', agent: auth.agent.id }, 'platform hand-over without a client certificate')
    return NextResponse.json({ error: 'a client certificate is required' }, { status: 403 })
  }
  const body = await req.json().catch(() => null)
  const p = validPlatform(body)
  if (!p) return NextResponse.json({ error: 'node, tokenId, secret and ca are needed, in their usual forms' }, { status: 400 })

  await savePlatform(auth.agent.id, p)
  logger.warn({ audit: 'agent-platform', agent: auth.agent.id, node: p.node, tokenId: p.tokenId }, 'Proxmox connection stored for an agent')
  return NextResponse.json({ ok: true })
}
