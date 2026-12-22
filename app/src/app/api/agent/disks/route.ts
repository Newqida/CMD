import { NextResponse } from 'next/server'
import { authenticateAgent } from '@/lib/agentAuth'
import { callerIp, touchAgent } from '@/lib/agents'
import { updateWish } from '@/lib/agentUpdate'
import { writeMetrics } from '@/lib/collect/prom'
import { diskMetrics, normalizeDisks } from '@/lib/diskReadings'
import { logger } from '@/lib/logger'
import { safeHost } from '@/lib/serverMetrics'
import { exposition } from '@/lib/sourceReadings'

// POST /api/agent/disks {disks:[…]} — health, temperature, hours and wear of this server's disks, those behind a RAID
// controller among them (agent/disks.go), every two minutes. Bearer the agent's own token. An agent speaks for the
// server it runs on and for no other; what it says is stored as figures and does nothing else.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const ip = callerIp(req.headers)
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-disks', ip, reason: auth.reason }, 'disks refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const body = (await req.json().catch(() => null)) as { disks?: unknown } | null
  if (!Array.isArray(body?.disks)) return NextResponse.json({ error: 'expected { disks: [...] }' }, { status: 400 })
  const disks = normalizeDisks(body.disks)
  try {
    if (disks.length) await writeMetrics(exposition(diskMetrics(disks), { cmd_host: safeHost(auth.agent.hostname), cmd_agent: auth.agent.id }, Date.now()))
    await touchAgent(auth.agent.id, { ip })
    return NextResponse.json({ ok: true, stored: disks.length, ...(await updateWish(auth.agent.id)) })
  } catch (e) {
    logger.warn({ audit: 'agent-disks', agent: auth.agent.id, error: (e as Error).message }, 'disks could not be stored')
    return NextResponse.json({ error: 'write failed' }, { status: 500 })
  }
}
