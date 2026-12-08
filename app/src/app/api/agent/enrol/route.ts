import { NextResponse } from 'next/server'
import { enrolAgent, callerIp, type EnrolFailure } from '@/lib/agents'
import { logger } from '@/lib/logger'

// POST /api/agent/enrol {token, hostname, os?, version?} — a server exchanges a one-time enrolment token
// for a token of its own (agent/, the `enrol` command). The secret comes back ONCE, in this answer.
// No session: the body carries the enrolment token, which the handler checks itself (see src/proxy.ts).
// Enrolling the same hostname again re-keys it — that is how a reinstalled server comes back.
export const dynamic = 'force-dynamic'

const STATUS: Record<EnrolFailure, number> = {
  'bad-token': 401,
  'expired': 401,
  'used-up': 401,
  'revoked': 401,
  'bad-hostname': 400,
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined)
  const token = str(body?.token, 128)
  const hostname = str(body?.hostname, 64)
  if (!token || !hostname) return NextResponse.json({ error: 'token and hostname are required' }, { status: 400 })

  const ip = callerIp(req.headers)
  const result = await enrolAgent({ token, hostname, os: str(body?.os, 64), version: str(body?.version, 32), ip })
  if (!result.ok) {
    logger.warn({ audit: 'agent-enrol', hostname, ip, reason: result.reason }, 'agent enrolment refused')
    return NextResponse.json({ error: result.reason }, { status: STATUS[result.reason] })
  }
  logger.info({ audit: 'agent-enrol', hostname, ip, agent: result.agent.id }, 'agent enrolled')
  return NextResponse.json({ agentToken: result.agentToken, hostname: result.agent.hostname, site: result.agent.site }, { status: 201 })
}
