// Who is calling: one place where every agent route decides it (platform/protocols.md, «Взаимный TLS»).
//
// Two factors, and the agent's own row says which of them apply to it:
//   mtls = true   the call must carry the client certificate this hub issued AND the agent's token;
//   mtls = false  token only — the honest fallback for a network whose proxy opens TLS, where a client
//                 certificate cannot survive by construction.
//
// The certificate is checked by nginx on the agents' own listener, which passes the result on in headers.
// Those headers are safe to read because nginx SETS them on every path into the app — the browser listener
// writes them empty — so nothing a client sends under these names survives the hop.
//
// nginx's own $ssl_client_fingerprint is sha1, so the certificate itself comes over instead
// ($ssl_client_escaped_cert) and the sha256 is taken here: one spelling of a fingerprint in the database,
// in the log and in this check.
import { X509Certificate } from 'crypto'
import { agentByToken, type AgentIdentity } from './agents'

/** nginx: $ssl_client_verify — SUCCESS, FAILED:…, NONE */
export const VERIFY_HEADER = 'x-cmd-client-verify'
/** nginx: $ssl_client_escaped_cert — the PEM, percent-escaped */
export const CERT_HEADER = 'x-cmd-client-cert'

export type AgentAuthFailure = 'no-token' | 'unknown-token' | 'no-cert' | 'cert-mismatch'

export interface AgentAuthOk {
  ok: true
  agent: AgentIdentity
  /** how this call proved itself, for the audit log */
  how: 'cert+token' | 'token'
}

const BEARER = /^Bearer\s+(.+)$/
const MAX_CERT_CHARS = 16_384

/**
 * The agent behind this request, or why it is refused. A failure never says which of the two factors was
 * wrong in its answer to the caller — the reason is for the log on this side.
 */
export async function authenticateAgent(headers: Headers): Promise<AgentAuthOk | { ok: false; reason: AgentAuthFailure }> {
  const token = (headers.get('authorization') ?? '').match(BEARER)?.[1]?.trim()
  if (!token) return { ok: false, reason: 'no-token' }
  const agent = await agentByToken(token)
  if (!agent) return { ok: false, reason: 'unknown-token' }

  const presented = clientCert(headers)

  if (!agent.mtls) {
    // token-only agent: a certificate it happens to present changes nothing, and its absence is no error
    const matches = presented !== null && presented.fingerprint === agent.certFingerprint
    return { ok: true, agent, how: matches ? 'cert+token' : 'token' }
  }
  if (!presented) return { ok: false, reason: 'no-cert' }
  // the fingerprint says it is the very certificate this hub issued; the CN says the certificate belongs
  // to this agent and not to another one of ours. Both, because either alone leaves a hole.
  if (!agent.certFingerprint || presented.fingerprint !== agent.certFingerprint) return { ok: false, reason: 'cert-mismatch' }
  if (presented.commonName !== agent.id) return { ok: false, reason: 'cert-mismatch' }
  return { ok: true, agent, how: 'cert+token' }
}

/** The verified client certificate of this request: its sha256 and its CN, or null when there is none. */
export function clientCert(headers: Headers): { fingerprint: string; commonName: string } | null {
  if (headers.get(VERIFY_HEADER) !== 'SUCCESS') return null
  const escaped = headers.get(CERT_HEADER)
  if (!escaped || escaped.length > MAX_CERT_CHARS) return null
  try {
    const cert = new X509Certificate(decodeURIComponent(escaped.replace(/\t/g, '\n')))
    return {
      fingerprint: cert.fingerprint256.replace(/:/g, '').toLowerCase(),
      commonName: cert.subject.split('\n').find((l) => l.startsWith('CN='))?.slice(3).trim() ?? '',
    }
  } catch {
    // nginx said the chain is good, so a certificate that cannot be read here is a bug on our side, not an
    // attack; it still means no certificate, because nothing can be checked against it
    return null
  }
}
