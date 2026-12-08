import { NextResponse } from 'next/server'
import { agentByToken } from '@/lib/agents'

// GET /api/agent/authz — nginx asks this before it lets a remote-write body through to VictoriaMetrics
// (auth_request in nginx/conf.d/app.conf). The answer is 204 with the agent's own identity in headers,
// which nginx turns into labels on the data, or 401. So an agent can only ever write as itself.
//
// No session: the Bearer token is the agent's own and is checked here (see src/proxy.ts).
// The body never reaches this route — nginx sends the sub-request without it.
//
// lastSeenAt is deliberately NOT updated here: a push arrives every few seconds and the row would be
// rewritten that often. Snapshots (hourly) keep that field; the Agents page reads it from there.
export const dynamic = 'force-dynamic'

const BEARER = 'Bearer '

export async function GET(req: Request) {
  const auth = req.headers.get('authorization') ?? ''
  if (!auth.startsWith(BEARER)) return new NextResponse(null, { status: 401 })
  const agent = await agentByToken(auth.slice(BEARER.length).trim())
  if (!agent) return new NextResponse(null, { status: 401 })
  return new NextResponse(null, {
    status: 204,
    headers: {
      'x-agent-id': agent.id,
      'x-agent-host': agent.hostname,
      'x-agent-site': agent.site ?? '',
    },
  })
}
