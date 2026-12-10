import { describe, test, expect, beforeAll, afterAll } from 'vitest'
import { execFileSync } from 'child_process'
import { mkdtempSync, rmSync, readFileSync } from 'fs'
import { generateKeyPairSync, X509Certificate } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'

// The CA that signs agent certificates (platform/protocols.md, «Взаимный TLS»). What matters here is what
// it REFUSES: a request that does not own its key, a key too weak to bother an attacker, and a subject the
// caller chose for itself. The happy path only has to produce a certificate the hub can recognise again.
const { looksLikeCsr, strongKey, signAgentCsr } = await import('@/lib/agentCa')

const hasOpenssl = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

let dir = ''

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'cmd-ca-test-'))
  process.env.AGENT_CA_DIR = dir
  if (!hasOpenssl) return
  // a CA of its own for the test, so nothing touches the real one
  execFileSync('openssl', ['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', join(dir, 'ca.key')])
  execFileSync('openssl', ['req', '-new', '-x509', '-sha256', '-key', join(dir, 'ca.key'), '-days', '1',
    '-subj', '/CN=CMD Agent CA (test)', '-out', join(dir, 'ca.crt')])
})

afterAll(() => {
  delete process.env.AGENT_CA_DIR
  if (dir) rmSync(dir, { recursive: true, force: true })
})

/** A certificate request the way the agent makes one: its own key, never leaving the machine. */
function csrFor(hostname: string, curve = 'prime256v1'): string {
  const key = join(dir, `${hostname}.key`)
  const csr = join(dir, `${hostname}.csr`)
  execFileSync('openssl', ['ecparam', '-name', curve, '-genkey', '-noout', '-out', key])
  execFileSync('openssl', ['req', '-new', '-sha256', '-key', key, '-subj', `/CN=${hostname}`, '-out', csr])
  return readFileSync(csr, 'utf8')
}

describe('what a certificate request has to look like', () => {
  test('a request with the wrong wrapper is refused before anything is written to disk', () => {
    expect(looksLikeCsr('-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----')).toBe(false)
    expect(looksLikeCsr('')).toBe(false)
    expect(looksLikeCsr('-----BEGIN CERTIFICATE REQUEST-----\nx\n-----END CERTIFICATE REQUEST-----')).toBe(true)
  })

  test('a request longer than a request could sensibly be is refused', () => {
    const huge = `-----BEGIN CERTIFICATE REQUEST-----\n${'a'.repeat(9000)}\n-----END CERTIFICATE REQUEST-----`
    expect(looksLikeCsr(huge)).toBe(false)
  })
})

describe('keys too weak to bother an attacker', () => {
  test('RSA under 2048 bits is refused, 2048 is taken', () => {
    const small = generateKeyPairSync('rsa', { modulusLength: 1024 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const fine = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(strongKey(small)).toBe(false)
    expect(strongKey(fine)).toBe(true)
  })

  test('a curve nobody chose is refused; P-256 is taken', () => {
    const odd = generateKeyPairSync('ec', { namedCurve: 'secp224r1' }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    const fine = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' }).toString()
    expect(strongKey(odd)).toBe(false)
    expect(strongKey(fine)).toBe(true)
  })

  test('anything that is not a public key at all is refused', () => {
    expect(strongKey('not a key')).toBe(false)
  })
})

describe.runIf(hasOpenssl)('signing', () => {
  test('the certificate names the agent id the hub gave out, not what the request asked for', async () => {
    const signed = await signAgentCsr({ csrPem: csrFor('srv-01'), agentId: 'clz9agentid001', hostname: 'srv-01' })
    expect('ok' in signed).toBe(false)
    if ('ok' in signed) return

    const cert = new X509Certificate(signed.certPem)
    expect(cert.subject).toContain('CN=clz9agentid001')
    expect(cert.issuer).toContain('CN=CMD Agent CA (test)')
    // the fingerprint is the identity the hub stores and nginx reports back later
    expect(signed.fingerprint).toBe(cert.fingerprint256.replace(/:/g, '').toLowerCase())
    expect(signed.fingerprint).toMatch(/^[0-9a-f]{64}$/)
    expect(signed.notAfter.getTime()).toBeGreaterThan(Date.now())
  })

  test('a client certificate and nothing more: it cannot sign others and cannot be a server', async () => {
    const signed = await signAgentCsr({ csrPem: csrFor('srv-02'), agentId: 'clz9agentid002', hostname: 'srv-02' })
    if ('ok' in signed) throw new Error('expected a certificate')
    const text = execFileSync('openssl', ['x509', '-noout', '-text'], { input: signed.certPem }).toString()
    expect(text).toContain('CA:FALSE')
    expect(text).toContain('TLS Web Client Authentication')
    expect(text).not.toContain('TLS Web Server Authentication')
  })

  test('two certificates never share a serial', async () => {
    const a = await signAgentCsr({ csrPem: csrFor('srv-03'), agentId: 'clz9agentid003', hostname: 'srv-03' })
    const b = await signAgentCsr({ csrPem: csrFor('srv-04'), agentId: 'clz9agentid004', hostname: 'srv-04' })
    if ('ok' in a || 'ok' in b) throw new Error('expected two certificates')
    expect(a.serial).not.toBe(b.serial)
  })

  test('a request that does not own its key is refused', async () => {
    // the body of a valid CSR with one byte of the signature changed
    const good = csrFor('srv-05')
    const lines = good.trim().split('\n')
    const middle = Math.floor(lines.length / 2)
    lines[middle] = lines[middle].startsWith('A') ? `B${lines[middle].slice(1)}` : `A${lines[middle].slice(1)}`
    const result = await signAgentCsr({ csrPem: lines.join('\n'), agentId: 'clz9agentid005', hostname: 'srv-05' })
    expect(result).toEqual({ ok: false, reason: 'bad-csr' })
  })

  test('an agent id that is not one is refused before openssl is reached', async () => {
    const result = await signAgentCsr({ csrPem: csrFor('srv-06'), agentId: '../../etc/passwd', hostname: 'srv-06' })
    expect(result).toEqual({ ok: false, reason: 'bad-agent-id' })
  })

  test('a hostname that is not one leaves the certificate without a SAN rather than with a forged one', async () => {
    const signed = await signAgentCsr({ csrPem: csrFor('srv-07'), agentId: 'clz9agentid007', hostname: 'srv 07; rm -rf /' })
    if ('ok' in signed) throw new Error('expected a certificate')
    const text = execFileSync('openssl', ['x509', '-noout', '-text'], { input: signed.certPem }).toString()
    expect(text).not.toContain('rm -rf')
  })

  test('with no CA there is no certificate, and the enrolment is told why', async () => {
    const kept = process.env.AGENT_CA_DIR
    process.env.AGENT_CA_DIR = join(dir, 'nowhere')
    const result = await signAgentCsr({ csrPem: csrFor('srv-08'), agentId: 'clz9agentid008', hostname: 'srv-08' })
    process.env.AGENT_CA_DIR = kept
    expect(result).toEqual({ ok: false, reason: 'no-ca' })
  })
})

describe.runIf(!hasOpenssl)('signing without openssl', () => {
  test('is skipped: openssl is in the runtime image but not in a bare node container', () => {
    expect(hasOpenssl).toBe(false)
  })
})
