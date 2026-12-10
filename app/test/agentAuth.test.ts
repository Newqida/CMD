import { describe, test, expect, vi, beforeEach } from 'vitest'
import { X509Certificate } from 'crypto'

// Who an agent call belongs to (platform/protocols.md, «Взаимный TLS»). Two factors, and the agent's own
// row decides which apply to it: an agent with a certificate must show it, one without must not be locked
// out by a mode its network cannot support. The database is stood in for; the rules are the subject.
vi.mock('@/lib/agents', async () => {
  const actual = await vi.importActual<typeof import('@/lib/agents')>('@/lib/agents')
  return { ...actual, agentByToken: vi.fn() }
})

const { agentByToken } = await import('@/lib/agents')
const { authenticateAgent, VERIFY_HEADER, CERT_HEADER } = await import('@/lib/agentAuth')

const byToken = agentByToken as unknown as ReturnType<typeof vi.fn>

// A throwaway certificate with an agent id in CN — the shape nginx hands over, nothing secret about it.
const CERT = `-----BEGIN CERTIFICATE-----
MIIBhzCCAS2gAwIBAgIUMLmZC5KGJXy2HNjsOFzv0y1e7qQwCgYIKoZIzj0EAwIw
GTEXMBUGA1UEAwwOY2x6OWFnZW50aWQwMDEwHhcNMjYxMjEwMTMyNzM2WhcNMzYx
MjA3MTMyNzM2WjAZMRcwFQYDVQQDDA5jbHo5YWdlbnRpZDAwMTBZMBMGByqGSM49
AgEGCCqGSM49AwEHA0IABNS9lZ/42T+niB+J1vrL2/SOnqMzVuM5Z8mSYBdixK18
6SNggOd+8pjjVuhs+9Qqx1YWpdoSal2sXab/d1xCSLyjUzBRMB0GA1UdDgQWBBQg
AE6JLJxOXpM78abKbBF77CHWQzAfBgNVHSMEGDAWgBQgAE6JLJxOXpM78abKbBF7
7CHWQzAPBgNVHRMBAf8EBTADAQH/MAoGCCqGSM49BAMCA0gAMEUCIHjVZpPfJuJo
vVKVpG/Tbmg0tsVsRh1R4YpdKcvG8WsnAiEAhL4kt2AvARrfsorI89FuFMOJ4Byu
/fKILcIM6ylmVFg=
-----END CERTIFICATE-----
`
const FINGERPRINT = new X509Certificate(CERT).fingerprint256.replace(/:/g, '').toLowerCase()

const mtlsAgent = {
  id: 'clz9agentid001', hostname: 'srv-01', site: null, isCollector: false, siteRefId: 1,
  mtls: true, certFingerprint: FINGERPRINT,
}
const tokenOnlyAgent = {
  id: 'clz9agentid002', hostname: 'srv-02', site: null, isCollector: false, siteRefId: 1,
  mtls: false, certFingerprint: null,
}

/** The headers of a call: the token, and what nginx says about the certificate it checked. */
function call(opts: { token?: string; verify?: string; cert?: string } = {}): Headers {
  const h = new Headers()
  if (opts.token) h.set('authorization', `Bearer ${opts.token}`)
  if (opts.verify) h.set(VERIFY_HEADER, opts.verify)
  if (opts.cert) h.set(CERT_HEADER, encodeURIComponent(opts.cert))
  return h
}

beforeEach(() => byToken.mockReset())

describe('an agent that speaks mutual TLS', () => {
  test('token and its own certificate: in, and the log knows it was both', async () => {
    byToken.mockResolvedValue(mtlsAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x', verify: 'SUCCESS', cert: CERT }))
    expect(auth).toMatchObject({ ok: true, how: 'cert+token' })
  })

  test('the token alone is not enough for it any more', async () => {
    byToken.mockResolvedValue(mtlsAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x' }))
    expect(auth).toEqual({ ok: false, reason: 'no-cert' })
  })

  test('somebody else’s certificate, however valid, is not its certificate', async () => {
    byToken.mockResolvedValue({ ...mtlsAgent, certFingerprint: 'f'.repeat(64) })
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x', verify: 'SUCCESS', cert: CERT }))
    expect(auth).toEqual({ ok: false, reason: 'cert-mismatch' })
  })

  test('the right certificate under another agent’s id is still refused', async () => {
    byToken.mockResolvedValue({ ...mtlsAgent, id: 'clz9agentid999' })
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x', verify: 'SUCCESS', cert: CERT }))
    expect(auth).toEqual({ ok: false, reason: 'cert-mismatch' })
  })

  test('a header that claims a certificate nginx did not check counts for nothing', async () => {
    byToken.mockResolvedValue(mtlsAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x', verify: 'FAILED:self signed certificate', cert: CERT }))
    expect(auth).toEqual({ ok: false, reason: 'no-cert' })
  })
})

describe('an agent whose network cannot carry a certificate', () => {
  test('the token alone lets it in — that mode exists on purpose', async () => {
    byToken.mockResolvedValue(tokenOnlyAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-y' }))
    expect(auth).toMatchObject({ ok: true, how: 'token' })
  })

  test('a certificate it happens to present changes nothing and breaks nothing', async () => {
    byToken.mockResolvedValue(tokenOnlyAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-y', verify: 'SUCCESS', cert: CERT }))
    expect(auth).toMatchObject({ ok: true })
  })
})

describe('no identity at all', () => {
  test('no token: refused, and the database is never asked', async () => {
    const auth = await authenticateAgent(call({ verify: 'SUCCESS', cert: CERT }))
    expect(auth).toEqual({ ok: false, reason: 'no-token' })
    expect(byToken).not.toHaveBeenCalled()
  })

  test('a token nobody knows, or one that was revoked: refused', async () => {
    byToken.mockResolvedValue(null)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-gone' }))
    expect(auth).toEqual({ ok: false, reason: 'unknown-token' })
  })

  test('a certificate that cannot be read is no certificate', async () => {
    byToken.mockResolvedValue(mtlsAgent)
    const auth = await authenticateAgent(call({ token: 'cmd-agent-x', verify: 'SUCCESS', cert: 'not a certificate' }))
    expect(auth).toEqual({ ok: false, reason: 'no-cert' })
  })
})
