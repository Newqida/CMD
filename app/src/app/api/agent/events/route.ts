import { NextResponse } from 'next/server'
import { authenticateAgent } from '@/lib/agentAuth'
import { callerIp, touchAgent } from '@/lib/agents'
import { MAX_BATCH, normalizeEvents, recordEvents } from '@/lib/agentEvents'
import { logger } from '@/lib/logger'

// POST /api/agent/events {events:[{at,kind,severity,subject,detail}]} — what changed on this server and
// when (platform/protocols.md: «важен момент, а не было/стало»). Bearer the agent's own token, and its
// client certificate when it has one.
//
// The events belong to the agent that sent them, full stop. A collector may speak for another machine's
// SNAPSHOT because an admin made it one, but it does not watch those machines between readings yet, so
// there is nothing here to attribute to anybody else — and inventing that path before it has a producer
// would only be a hole to walk through.
//
// Nothing in a batch can make the hub do anything: events are stored, trimmed and shown. A batch that is
// half unreadable is taken as far as it can be read, and what was dropped is said in the answer, so an
// agent and a hub cannot drift apart in silence.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const ip = callerIp(req.headers)
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-events', ip, reason: auth.reason }, 'events refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const body = await req.json().catch(() => null)
  const { events, dropped } = normalizeEvents(body)
  if (events.length === 0 && dropped === 0) {
    return NextResponse.json({ error: `expected { events: [...] }, at most ${MAX_BATCH} at a time` }, { status: 400 })
  }

  try {
    const stored = await recordEvents(auth.agent.id, events)
    await touchAgent(auth.agent.id, { ip })
    if (dropped > 0) {
      logger.warn({ audit: 'agent-events', agent: auth.agent.id, ip, stored, dropped }, 'some events could not be read')
    } else if (stored > 0) {
      logger.info({ audit: 'agent-events', agent: auth.agent.id, ip, stored }, 'events stored')
    }
    return NextResponse.json({ ok: true, stored, dropped })
  } catch (e) {
    logger.warn({ audit: 'agent-events', agent: auth.agent.id, error: (e as Error).message }, 'events write failed')
    return NextResponse.json({ error: 'write failed' }, { status: 500 })
  }
}
