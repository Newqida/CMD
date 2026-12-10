import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { callerIp, touchAgent } from '@/lib/agents'
import { authenticateAgent } from '@/lib/agentAuth'
import { prisma } from '@/lib/prisma'
import { claimPowerTask, finishPowerTask, mayCarryOutPower } from '@/lib/powerTasks'

// The site's end of power (platform/plan.md, этап 3: «питание машин чужой площадки»).
//
// GET  /api/agent/power — "is there anything for me": one row to carry out, or 204. Taking it is part of
//      the same call, so two collectors of one site cannot both act on it.
// POST /api/agent/power — "this is what happened": { id, ok, detail }.
//
// This is the only route whose answer can carry a command, and it is the one route that insists on the
// client certificate: lib/powerTasks.ts holds that rule. An agent without the grant gets 403 and a line in
// the log, because "nothing for you" would hide a misconfigured invitation for weeks.
export const dynamic = 'force-dynamic'

/** The grant is on the agent's row, which authenticateAgent does not carry — it is needed nowhere else. */
async function grantOf(id: string) {
  const row = await prisma.agent.findUnique({ where: { id }, select: { mayPower: true } })
  return row?.mayPower ?? false
}

export async function GET(req: NextRequest) {
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-power', ip: callerIp(req.headers), reason: auth.reason }, 'power poll refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const agent = auth.agent
  const may = mayCarryOutPower({ isCollector: agent.isCollector, mayPower: await grantOf(agent.id) }, auth.how)
  if (!may.ok) {
    logger.warn({ audit: 'agent-power', agent: agent.id, reason: may.reason }, 'power poll from an agent without the right')
    return NextResponse.json({ error: 'this agent may not act on power' }, { status: 403 })
  }

  const task = await claimPowerTask(agent.id, auth.how)
  await touchAgent(agent.id, { ip: callerIp(req.headers) })
  if (!task) return new NextResponse(null, { status: 204 })

  logger.warn({ audit: 'agent-power', agent: agent.id, task: task.id, action: task.action, target: task.target },
    'power task handed to the collector')
  return NextResponse.json(task)
}

export async function POST(req: NextRequest) {
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-power', ip: callerIp(req.headers), reason: auth.reason }, 'power report refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const agent = auth.agent
  // the report is accepted on the same terms as the row was handed out: nothing about a power action is
  // allowed to rest on the token alone
  const may = mayCarryOutPower({ isCollector: agent.isCollector, mayPower: await grantOf(agent.id) }, auth.how)
  if (!may.ok) {
    logger.warn({ audit: 'agent-power', agent: agent.id, reason: may.reason }, 'power report from an agent without the right')
    return NextResponse.json({ error: 'this agent may not act on power' }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { id?: unknown; ok?: unknown; detail?: unknown } | null
  const id = typeof body?.id === 'string' ? body.id : ''
  if (!id) return NextResponse.json({ error: 'expected { id, ok, detail }' }, { status: 400 })
  const ok = body?.ok === true
  const detail = typeof body?.detail === 'string' ? body.detail : ''

  const closed = await finishPowerTask(agent.id, id, ok, detail)
  if (!closed) {
    // the row expired while the agent was working, or it belongs to somebody else: either way the journal
    // keeps what it already says
    logger.warn({ audit: 'agent-power', agent: agent.id, task: id }, 'power report for a task that is not open')
    return NextResponse.json({ error: 'no such open task' }, { status: 409 })
  }
  logger.warn({ audit: 'agent-power', agent: agent.id, task: id, ok, detail }, 'power task reported back')
  return NextResponse.json({ ok: true })
}
