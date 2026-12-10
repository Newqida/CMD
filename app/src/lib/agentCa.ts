// The hub's own certificate authority for agents (platform/protocols.md, «Взаимный TLS»): a self-signed CA
// whose key never leaves this machine. An agent makes its key locally, sends a CSR with its enrolment and
// gets back a client certificate with its agent id in CN. From then on every call carries the certificate
// AND the token — something the server has and something it knows, so one of them leaking is not access.
//
// Why openssl and not a library: the CA must exist before the app does. install.sh creates it and nginx
// needs the files to start its agent listener, so the bootstrap is a shell script with openssl either way
// (scripts/agent-ca-init.sh; the image already carries openssl for Prisma). One tool in one place beats a
// new dependency inside a security path.
import { spawn } from 'child_process'
import { existsSync } from 'fs'
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { X509Certificate, createPublicKey, randomBytes } from 'crypto'

/** 90 days (protocols.md): short enough that a forgotten certificate dies by itself. */
export const CLIENT_CERT_DAYS = 90
/** the agent renews at 2/3 of the life, early enough that a few missed calls change nothing */
export const RENEW_AFTER_DAYS = 60

const OPENSSL_TIMEOUT_MS = 10_000
const SERIAL_BYTES = 16
const MIN_RSA_BITS = 2048
const ALLOWED_CURVES = ['prime256v1', 'secp384r1']
/** CN is the agent id: a cuid, so letters and digits only. Anything else never reaches openssl. */
const AGENT_ID = /^[a-z0-9]{8,64}$/i
const HOSTNAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

export type SignFailure =
  | 'no-ca'
  | 'bad-csr'
  | 'weak-key'
  | 'bad-agent-id'
  | 'openssl-failed'

export interface SignedCert {
  certPem: string
  /** sha256 of the certificate: what the hub stores and what nginx reports on every later call */
  fingerprint: string
  serial: string
  notAfter: Date
}

export const caDir = (): string => process.env.AGENT_CA_DIR ?? '/agent-ca'

const caCertPath = (): string => join(caDir(), 'ca.crt')
const caKeyPath = (): string => join(caDir(), 'ca.key')

/** Is there a CA to sign with? Without one CMD keeps working in token-only mode. */
export const caReady = (): boolean => existsSync(caCertPath()) && existsSync(caKeyPath())

/** The CA certificate the agent needs to recognise the hub. Public by nature — it is not a secret. */
export async function caCertPem(): Promise<string | null> {
  if (!existsSync(caCertPath())) return null
  return readFile(caCertPath(), 'utf8').catch(() => null)
}

/**
 * Signs an agent's CSR. The subject is ours, not the agent's: whatever the request says, the certificate
 * names the agent id this hub gave out, so a server cannot ask to be called something else.
 */
export async function signAgentCsr(input: {
  csrPem: string
  agentId: string
  hostname: string
}): Promise<SignedCert | { ok: false; reason: SignFailure }> {
  if (!AGENT_ID.test(input.agentId)) return { ok: false, reason: 'bad-agent-id' }
  if (!caReady()) return { ok: false, reason: 'no-ca' }
  if (!looksLikeCsr(input.csrPem)) return { ok: false, reason: 'bad-csr' }

  const dir = await mkdtemp(join(tmpdir(), 'cmd-csr-'))
  try {
    const csr = join(dir, 'csr.pem')
    const ext = join(dir, 'ext.cnf')
    await writeFile(csr, input.csrPem, { mode: 0o600 })
    await writeFile(ext, extensions(input.hostname), { mode: 0o600 })

    // the CSR has to prove it owns the key it carries, or signing it would mean nothing
    const verified = await openssl(['req', '-in', csr, '-noout', '-verify'])
    if (!verified.ok) return { ok: false, reason: 'bad-csr' }

    const pub = await openssl(['req', '-in', csr, '-noout', '-pubkey'])
    if (!pub.ok || !strongKey(pub.stdout)) return { ok: false, reason: 'weak-key' }

    const signed = await openssl([
      'x509', '-req', '-in', csr,
      '-CA', caCertPath(), '-CAkey', caKeyPath(),
      '-days', String(CLIENT_CERT_DAYS),
      '-sha256',
      '-set_serial', `0x${serial()}`,
      '-subj', `/CN=${input.agentId}`,
      '-extfile', ext,
    ])
    if (!signed.ok) return { ok: false, reason: 'openssl-failed' }
    return describe(signed.stdout)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

/** What the hub keeps about a certificate it just issued; the fingerprint is the identity it checks later. */
function describe(certPem: string): SignedCert | { ok: false; reason: SignFailure } {
  try {
    const cert = new X509Certificate(certPem)
    return {
      certPem,
      fingerprint: cert.fingerprint256.replace(/:/g, '').toLowerCase(),
      serial: cert.serialNumber.toLowerCase(),
      notAfter: new Date(cert.validTo),
    }
  } catch {
    return { ok: false, reason: 'openssl-failed' }
  }
}

/** A client certificate and nothing else: no signing other certificates, no server authentication. */
function extensions(hostname: string): string {
  const san = HOSTNAME.test(hostname) ? `subjectAltName=DNS:${hostname}\n` : ''
  return [
    'basicConstraints=critical,CA:FALSE',
    'keyUsage=critical,digitalSignature,keyEncipherment',
    'extendedKeyUsage=clientAuth',
    san,
  ].join('\n')
}

/** Rejects keys too small to bother an attacker: RSA under 2048 bits and curves we did not choose. */
export function strongKey(publicKeyPem: string): boolean {
  try {
    const key = createPublicKey(publicKeyPem)
    const details = key.asymmetricKeyDetails ?? {}
    if (key.asymmetricKeyType === 'rsa') return (details.modulusLength ?? 0) >= MIN_RSA_BITS
    if (key.asymmetricKeyType === 'ec') return ALLOWED_CURVES.includes(details.namedCurve ?? '')
    if (key.asymmetricKeyType === 'ed25519') return true
    return false
  } catch {
    return false
  }
}

/** A cheap shape check before anything is written to disk or handed to openssl. */
export function looksLikeCsr(pem: string): boolean {
  const body = pem.trim()
  return (
    body.length > 0 &&
    body.length <= 8192 &&
    body.startsWith('-----BEGIN CERTIFICATE REQUEST-----') &&
    body.endsWith('-----END CERTIFICATE REQUEST-----')
  )
}

/** A positive 128-bit serial: random, so two certificates never collide, and never negative in DER. */
function serial(): string {
  const bytes = randomBytes(SERIAL_BYTES)
  const head = bytes[0] & 0x7f
  return [head, ...Array.from(bytes.subarray(1))].map((b) => b.toString(16).padStart(2, '0')).join('')
}

interface Run { ok: boolean; stdout: string; stderr: string }

/** openssl with arguments as an array: no shell, so nothing in them can be read as a command. */
function openssl(args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    const proc = spawn('openssl', args, { timeout: OPENSSL_TIMEOUT_MS })
    let stdout = ''
    let stderr = ''
    proc.stdout.on('data', (d) => { stdout += String(d) })
    proc.stderr.on('data', (d) => { stderr += String(d) })
    proc.on('error', () => resolve({ ok: false, stdout: '', stderr: 'openssl is not available' }))
    proc.on('close', (code) => resolve({ ok: code === 0, stdout, stderr }))
  })
}
