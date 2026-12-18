import { NextRequest, NextResponse } from 'next/server'
import { logger } from '@/lib/logger'
import { callerIp } from '@/lib/agents'
import { authenticateAgent } from '@/lib/agentAuth'
import { parseOffer, registerAgentTerminal } from '@/lib/terminal/agentHost'
import { moduleOn } from '@/lib/inventory'

// POST /api/agent/terminal {host?, port?, user?, hostKeys} — a server lets the web terminal in
// (agent/setup-terminal.sh). It becomes a machine in the terminal's list, its host keys are remembered so the
// first connection is checked rather than trusted, and the answer carries the terminal's public key for the
// script to authorise. The rules about what an agent may claim are in lib/terminal/agentHost.ts.
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const ip = callerIp(req.headers)
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-terminal', ip, reason: auth.reason }, 'terminal registration refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  // the key is the hub's to give: without it there is nothing the server could authorise
  const publicKey = (process.env.TERMINAL_PUBLIC_KEY ?? '').trim()
  if (!/^ssh-ed25519 [A-Za-z0-9+/=]+( \S+)?$/.test(publicKey)) {
    return NextResponse.json({ error: 'this hub does not know its terminal key yet — run ./install.sh --update on the hub' }, { status: 503 })
  }
  const { offer, error } = parseOffer(await req.json().catch(() => null), ip)
  if (!offer) return NextResponse.json({ error }, { status: 400 })

  const r = await registerAgentTerminal(auth.agent, offer)
  if (!r.ok) {
    logger.warn({ audit: 'agent-terminal', agent: auth.agent.id, host: offer.host, port: offer.port, error: r.error }, 'terminal registration refused')
    return NextResponse.json({ error: r.error }, { status: r.status })
  }
  logger.warn({ audit: 'agent-terminal', agent: auth.agent.id, how: auth.how, alias: r.alias, target: `${offer.user}@${offer.host}:${offer.port}`, hostKeys: r.hostKeys }, 'server registered itself in the web terminal')
  return NextResponse.json({ alias: r.alias, publicKey, hostKeys: r.hostKeys, terminalModule: moduleOn('terminal') })
}
