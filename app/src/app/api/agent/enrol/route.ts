import { NextResponse } from 'next/server'
import { enrolAgent, callerIp, setAgentCert, clearAgentCert, type EnrolFailure } from '@/lib/agents'
import { caCertPem, caReady, signAgentCsr, CLIENT_CERT_DAYS, RENEW_AFTER_DAYS } from '@/lib/agentCa'
import { issuePeer } from '@/lib/vpn'
import { agentListenerUrl } from '@/lib/hubUrl'
import { logger } from '@/lib/logger'

// POST /api/agent/enrol {token, hostname, os?, version?, csr?} — a server exchanges a one-time enrolment
// token for a token of its own (agent/, the `enrol` command). The secret comes back ONCE, in this answer.
// No session: the body carries the enrolment token, which the handler checks itself (see src/proxy.ts).
// Enrolling the same hostname again re-keys it — that is how a reinstalled server comes back.
//
// With a `csr` the same exchange also hands out a client certificate (platform/protocols.md, «Взаимный
// TLS»): the agent made the key itself, so the key never travels, and from then on its calls carry the
// certificate as well as the token. Without a `csr` the server stays in token-only mode, which is the
// honest fallback for a network whose proxy opens TLS — and then any certificate it had is forgotten,
// rather than kept as something the hub would go on expecting.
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
  const csr = str(body?.csr, 8192)
  if (!token || !hostname) return NextResponse.json({ error: 'token and hostname are required' }, { status: 400 })

  const ip = callerIp(req.headers)
  const result = await enrolAgent({ token, hostname, os: str(body?.os, 64), version: str(body?.version, 32), ip })
  if (!result.ok) {
    logger.warn({ audit: 'agent-enrol', hostname, ip, reason: result.reason }, 'agent enrolment refused')
    return NextResponse.json({ error: result.reason }, { status: STATUS[result.reason] })
  }

  // A place in the private link, when the hub has one (lib/vpn.ts). Like the certificate, it is handed
  // out once and is not a condition of enrolling: a hub without a tunnel enrols servers exactly as before.
  // A server that stays out of the tunnel says so — the hub's own machine does.
  const vpn = body?.noVpn === true ? null : await issuePeer(result.agent.id)

  const cert = csr ? await issueCert({ csr, agentId: result.agent.id, hostname, ip, agentUrl: agentListenerUrl(vpn !== null) }) : null
  if (!cert) await clearAgentCert(result.agent.id)

  logger.info({ audit: 'agent-enrol', hostname, ip, agent: result.agent.id, mtls: cert !== null, vpn: vpn !== null }, 'agent enrolled')
  return NextResponse.json({
    agentToken: result.agentToken,
    hostname: result.agent.hostname,
    site: result.agent.site,
    mtls: cert !== null,
    ...(cert ?? {}),
    ...(vpn ? { vpn } : {}),
  }, { status: 201 })
}

/**
 * Signs the agent's request and remembers the certificate. A failure here is not a failure of the
 * enrolment: the server is already in, and it degrades to token-only with a line in the log, instead of
 * being left outside over something only this hub can fix.
 */
async function issueCert(input: { csr: string; agentId: string; hostname: string; ip?: string; agentUrl: string }) {
  if (!caReady()) {
    logger.warn({ audit: 'agent-cert', agent: input.agentId, ip: input.ip }, 'no agent CA: enrolled token-only (run scripts/agent-ca-init.sh)')
    return null
  }
  // A certificate with nowhere to show it is worse than none: the hub would then expect both factors from
  // this agent while its only address — the browser port — is the one place the certificate is not checked,
  // and every call it makes would be refused. So the agents' listener has to be named first.
  const { agentUrl } = input
  if (!agentUrl) {
    logger.warn({ audit: 'agent-cert', agent: input.agentId, ip: input.ip }, 'CMD_AGENT_URL is not set: enrolled token-only, nowhere to present a certificate')
    return null
  }
  const signed = await signAgentCsr({ csrPem: input.csr, agentId: input.agentId, hostname: input.hostname })
  if ('ok' in signed) {
    logger.warn({ audit: 'agent-cert', agent: input.agentId, ip: input.ip, reason: signed.reason }, 'agent certificate refused')
    return null
  }
  await setAgentCert(input.agentId, { fingerprint: signed.fingerprint, serial: signed.serial, notAfter: signed.notAfter })
  logger.info({ audit: 'agent-cert', agent: input.agentId, ip: input.ip, serial: signed.serial, notAfter: signed.notAfter.toISOString() }, 'agent certificate issued')
  return {
    clientCert: signed.certPem,
    caCert: (await caCertPem()) ?? '',
    certNotAfter: signed.notAfter.toISOString(),
    certDays: CLIENT_CERT_DAYS,
    renewAfterDays: RENEW_AFTER_DAYS,
    // Where a certificate-carrying call goes: the agents' own listener. Only the admin knows this address,
    // so it is configuration rather than a guess — and without it no certificate is issued at all (above).
    agentUrl,
  }
}
