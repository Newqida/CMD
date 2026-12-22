import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { callerIp } from '@/lib/agents'
import { authenticateAgent } from '@/lib/agentAuth'
import { sourcePublicKey } from '@/lib/sourceSeal'
import { updateWish } from '@/lib/agentUpdate'
import { noteCollectorKey, noteLocalBmc, sourcesFor, takeResults } from '@/lib/sources'

// POST /api/agent/sources { publicKey, results } — a collector says what it read since last time and gets the list of
// what to read (agent/sources.go). The list names a kind, an address and a password only this collector can open; it
// carries no command, and the collector knows no other way to use it than to read. The one exception is the fan speed
// of a server whose admin turned that on, and only a collector whose own machine allows it acts on it (agent/fans.go).
//
// Only on the client certificate as well as the token: whoever could answer here with a key of their own would be
// the one the next password is sealed to.
export const dynamic = 'force-dynamic'

const MAX_BYTES = 24 * 1024 * 1024

export async function POST(req: NextRequest) {
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-sources', ip: callerIp(req.headers), reason: auth.reason }, 'sources refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const agent = auth.agent
  if (Number(req.headers.get('content-length') ?? 0) > MAX_BYTES) return NextResponse.json({ error: 'too large' }, { status: 413 })
  const body = (await req.json().catch(() => null)) as { publicKey?: unknown; results?: unknown; localBmc?: unknown } | null
  // A server that is no collector reads one thing at most: its own management controller, from inside, with no password.
  // Asked by the installer on every server, so the refusal is ordinary and not worth a line in the log.
  if (!agent.isCollector && body?.localBmc !== true) return NextResponse.json({ error: 'not a collector' }, { status: 403 })
  if (agent.isCollector && auth.how !== 'cert+token') {
    logger.warn({ audit: 'agent-sources', agent: agent.id }, 'sources asked for without a client certificate')
    return NextResponse.json({ error: 'a client certificate is required' }, { status: 403 })
  }
  if (!body || !sourcePublicKey(body.publicKey)) return NextResponse.json({ error: 'expected { publicKey, results }' }, { status: 400 })

  if (agent.isCollector) await noteCollectorKey(agent.id, body.publicKey as string)
  await noteLocalBmc(agent, body.localBmc)
  await takeResults(agent, body.results)
  return NextResponse.json({ sources: await sourcesFor(agent.id, !agent.isCollector), ...(await updateWish(agent.id)) })
}
