import { NextResponse } from 'next/server'
import { authenticateAgent } from '@/lib/agentAuth'
import { callerIp, setAgentCert, touchAgent } from '@/lib/agents'
import { caCertPem, caReady, signAgentCsr, CLIENT_CERT_DAYS, RENEW_AFTER_DAYS } from '@/lib/agentCa'
import { logger } from '@/lib/logger'

// POST /api/agent/cert {csr} — the agent renews its own client certificate (platform/protocols.md,
// «Взаимный TLS»): 90 days of life, renewed at 2/3 of it, by presenting the one it is still holding.
//
// Both factors are required here, and the certificate must be the one this hub issued: renewal is the one
// call that hands out a new identity, so a token alone must never be enough for it. An agent that let its
// certificate expire has no way back in through this door — it enrols again with a new invitation, which
// is a state somebody can see and fix, rather than silence.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const ip = callerIp(req.headers)
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-cert-renew', ip, reason: auth.reason }, 'certificate renewal refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  if (auth.how !== 'cert+token') {
    logger.warn({ audit: 'agent-cert-renew', ip, agent: auth.agent.id }, 'certificate renewal needs the current certificate')
    return NextResponse.json({ error: 'client certificate required' }, { status: 401 })
  }
  if (!caReady()) return NextResponse.json({ error: 'no certificate authority' }, { status: 503 })

  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const csr = typeof body?.csr === 'string' && body.csr.length <= 8192 ? body.csr : null
  if (!csr) return NextResponse.json({ error: 'csr is required' }, { status: 400 })

  const signed = await signAgentCsr({ csrPem: csr, agentId: auth.agent.id, hostname: auth.agent.hostname })
  if ('ok' in signed) {
    logger.warn({ audit: 'agent-cert-renew', ip, agent: auth.agent.id, reason: signed.reason }, 'certificate renewal refused')
    return NextResponse.json({ error: signed.reason }, { status: 400 })
  }
  await setAgentCert(auth.agent.id, { fingerprint: signed.fingerprint, serial: signed.serial, notAfter: signed.notAfter })
  await touchAgent(auth.agent.id, { ip })
  logger.info({ audit: 'agent-cert-renew', ip, agent: auth.agent.id, serial: signed.serial, notAfter: signed.notAfter.toISOString() }, 'agent certificate renewed')

  return NextResponse.json({
    clientCert: signed.certPem,
    caCert: (await caCertPem()) ?? '',
    certNotAfter: signed.notAfter.toISOString(),
    certDays: CLIENT_CERT_DAYS,
    renewAfterDays: RENEW_AFTER_DAYS,
  })
}
