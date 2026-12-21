// HTTPS of the site itself (INSTALL.md, "HTTPS").
//
// The hub makes its own certificate, so that every installation has HTTPS with no domain, no internet and no
// company in the middle: a small certificate authority of its own signs a certificate for the names and addresses
// this machine is opened at. A browser is told to trust that authority once. A site with a certificate from
// elsewhere — bought, or signed by a company's own PKI — uploads it, and it is served for its name BESIDE the
// hub's, never instead of it: a bad upload can therefore not close the door it came through.
//
// This is not the agents' CA (lib/agentCa.ts) and must not be. This one goes into people's trust stores, where an
// ordinary authority could vouch for any site in the world; so it carries name constraints, and a stolen key of it
// is good for private addresses and this hub's own names — not for anybody's bank.
//
// Files, in a folder only the application and nginx see (nginx/web.sh watches live/ and reloads):
//   ca/ca.crt, ca/ca.key          the authority — 10 years
//   live/hub.pem                  key + certificate it signed — 397 days, renewed by the application
//   live/own.pem, live/own.names  the uploaded one, and the names nginx serves it for
import { spawn } from 'child_process'
import { constants, existsSync } from 'fs'
import { access, chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'fs/promises'
import { isIP, isIPv4 } from 'net'
import { tmpdir } from 'os'
import { join } from 'path'
import { X509Certificate, createPrivateKey, randomBytes, type KeyObject } from 'crypto'
import { logger } from './logger'
import { ownHttps, siteHost } from './hubUrl'
import { hubAddress, vpnReady } from './vpn'

const CA_DAYS = 3650
/** one day under the 398 browsers put up with */
const CERT_DAYS = 397
const RENEW_BEFORE_DAYS = 60
/** an uploaded certificate is somebody's errand, so they hear about it early */
export const WARN_BEFORE_DAYS = 30
const CHECK_EVERY_MS = 12 * 3600_000
const DAY_MS = 86_400_000
const OPENSSL_TIMEOUT_MS = 10_000
export const MAX_PEM_BYTES = 64 * 1024
const MAX_CHAIN = 8
const MIN_RSA_BITS = 2048

const PRIVATE_NETS = ['10.0.0.0/255.0.0.0', '172.16.0.0/255.240.0.0', '192.168.0.0/255.255.0.0', '127.0.0.0/255.0.0.0']
/** names that exist only inside somebody's network, never on the internet */
const LOCAL_ZONES = ['localhost', 'local', 'lan', 'internal', 'home.arpa']

const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/

const root = (): string => process.env.CMD_WEB_TLS_DIR ?? '/web-tls'
const caCrt = (): string => join(root(), 'ca', 'ca.crt')
const caKey = (): string => join(root(), 'ca', 'ca.key')
const hubPem = (): string => join(root(), 'live', 'hub.pem')
const ownPem = (): string => join(root(), 'live', 'own.pem')
const ownNames = (): string => join(root(), 'live', 'own.names')

export type CertInfo = { names: string[]; issuer: string; notAfter: string; daysLeft: number }

const daysLeft = (c: X509Certificate): number => Math.floor((new Date(c.validTo).getTime() - Date.now()) / DAY_MS)

/** the names a certificate speaks for, addresses included */
export function namesOf(c: X509Certificate): string[] {
  return (c.subjectAltName ?? '').split(',')
    .map((s) => /^\s*(?:DNS|IP Address):(.+)$/.exec(s)?.[1].trim().toLowerCase() ?? '')
    .filter(Boolean)
}

function commonName(dn: string): string {
  const pick = (k: string) => new RegExp(`^${k}=(.+)$`, 'm').exec(dn)?.[1]
  return pick('O') ?? pick('CN') ?? dn.replace(/\n/g, ', ')
}

const info = (c: X509Certificate): CertInfo =>
  ({ names: namesOf(c), issuer: commonName(c.issuer), notAfter: new Date(c.validTo).toISOString(), daysLeft: daysLeft(c) })

async function certIn(file: string): Promise<X509Certificate | null> {
  try {
    const first = (await readFile(file, 'utf8')).match(CERT_BLOCK)?.[0]
    return first ? new X509Certificate(first) : null
  } catch {
    return null
  }
}

/** What the hub's certificate has to say: the address people open, and what install.sh knows this machine as. */
export function wantedNames(): string[] {
  const all = [siteHost(), ...(process.env.CMD_WEB_NAMES ?? '').split(/[\s,]+/), 'localhost', '127.0.0.1', vpnReady() ? hubAddress() : '']
  return [...new Set(all.map((n) => n.trim().toLowerCase()).filter((n) => isIPv4(n) || HOST.test(n)))]
}

const covers = (c: X509Certificate, name: string): boolean =>
  (isIP(name) ? c.checkIP(name) : c.checkHost(name, { subject: 'never' })) !== undefined

const san = (names: string[]): string => names.map((n) => (isIP(n) ? `IP:${n}` : `DNS:${n}`)).join(',')

/** what an authority made today may sign: private networks, local zones, and the names this hub has now */
export function permittedNames(names: string[]): string {
  return [
    ...PRIVATE_NETS.map((n) => `permitted;IP:${n}`),
    ...names.filter((n) => isIP(n)).map((n) => `permitted;IP:${n}/255.255.255.255`),
    ...LOCAL_ZONES.map((z) => `permitted;DNS:${z}`),
    ...names.filter((n) => !isIP(n)).map((n) => `permitted;DNS:${n}`),
  ].join(',')
}

const serial = (): string => {
  const b = randomBytes(16)
  b[0] = (b[0] & 0x7f) | 0x40   // positive and never short in DER
  return `0x${b.toString('hex')}`
}

async function put(file: string, text: string, mode: number): Promise<void> {
  const tmp = `${file}.${randomBytes(4).toString('hex')}.new`
  await writeFile(tmp, text, { mode })
  await chmod(tmp, mode)
  await rename(tmp, file)   // whole or not at all: nginx may read it at any moment
}

async function makeCa(names: string[]): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'cmd-web-'))
  try {
    const key = join(dir, 'ca.key')
    await openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', key])
    // named after the hub, so that two hubs in one trust store can be told apart
    const cn = `CMD ${siteHost() || 'hub'}`.slice(0, 64)
    const crt = await openssl(['req', '-new', '-x509', '-sha256', '-key', key, '-days', String(CA_DAYS), '-set_serial', serial(),
      '-subj', `/O=Command Center/CN=${cn}`,
      '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
      '-addext', 'keyUsage=critical,keyCertSign,cRLSign',
      '-addext', `nameConstraints=critical,${permittedNames(names)}`])
    await put(caKey(), await readFile(key, 'utf8'), 0o600)
    await put(caCrt(), crt, 0o644)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function sign(names: string[]): Promise<{ pem: string; cert: X509Certificate }> {
  const dir = await mkdtemp(join(tmpdir(), 'cmd-web-'))
  try {
    const [key, csr, ext, crt] = ['hub.key', 'hub.csr', 'ext.cnf', 'hub.crt'].map((f) => join(dir, f))
    await openssl(['ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', key])
    await openssl(['req', '-new', '-sha256', '-key', key, '-subj', '/CN=CMD', '-out', csr])
    await writeFile(ext, ['basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth', `subjectAltName=${san(names)}`, 'authorityKeyIdentifier=keyid', ''].join('\n'))
    await openssl(['x509', '-req', '-in', csr, '-CA', caCrt(), '-CAkey', caKey(), '-days', String(CERT_DAYS), '-sha256',
      '-set_serial', serial(), '-extfile', ext, '-out', crt])
    // the way a browser will look at it: a name outside the authority's constraints fails here and not there
    await openssl(['verify', '-purpose', 'sslserver', '-CAfile', caCrt(), crt])
    const cert = await readFile(crt, 'utf8')
    return { pem: `${cert.trim()}\n${(await readFile(key, 'utf8')).trim()}\n`, cert: new X509Certificate(cert) }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

export type HubCertState = 'kept' | 'issued' | 'off'

/** Makes what is missing, renews what is ending, reissues when the hub gained a name. Safe to call at any time. */
export async function ensureHubCert(): Promise<HubCertState> {
  try {
    await mkdir(join(root(), 'ca'), { recursive: true, mode: 0o700 })
    await mkdir(join(root(), 'live'), { recursive: true, mode: 0o700 })
    await access(join(root(), 'live'), constants.W_OK)
  } catch {
    logger.warn({ audit: 'web-tls', dir: root() }, 'no folder to keep the site certificate in — HTTPS of its own stays off (install.sh makes it)')
    return 'off'
  }
  const names = wantedNames()
  if (existsSync(caCrt()) !== existsSync(caKey())) {
    logger.error({ audit: 'web-tls', dir: root() }, 'half of the site certificate authority is missing — move ca/ aside by hand')
    return 'off'
  }
  let fresh = !existsSync(caCrt())
  if (fresh) await makeCa(names)

  const ca = await certIn(caCrt())
  const current = await certIn(hubPem())
  // names the authority turned out not to be allowed: signing them again every start would not change that
  const refused = new Set((await readFile(join(root(), 'ca', 'refused'), 'utf8').catch(() => '')).split('\n'))
  if (!fresh && ca && current && current.checkIssued(ca) && daysLeft(current) > RENEW_BEFORE_DAYS
      && names.every((n) => covers(current, n) || refused.has(n))) return 'kept'

  let wanted = names
  let made = await sign(wanted).catch(() => null)
  if (!made && !fresh) {
    // The hub is called something its authority was never allowed to vouch for. Without the address people open
    // the certificate would be of no use to anyone, so then a new authority is made (and has to be trusted anew);
    // a secondary name is left out instead.
    const allowed: string[] = []
    for (const n of names) if (await sign([n]).then(() => true, () => false)) allowed.push(n)
    const main = siteHost()
    if (main && names.includes(main) && !allowed.includes(main)) {
      logger.warn({ audit: 'web-tls', name: main }, 'the hub moved to a name its certificate authority may not sign — a new authority is made, browsers have to trust it again')
      await makeCa(names)
      fresh = true
    } else {
      wanted = allowed
    }
    made = await sign(wanted)
  }
  if (!made) throw new Error('openssl could not issue the certificate of the site')
  await put(join(root(), 'ca', 'refused'), names.filter((n) => !wanted.includes(n)).join('\n'), 0o600)
  await put(hubPem(), made.pem, 0o600)
  logger.info({ audit: 'web-tls', names: wanted, until: made.cert.validTo, newAuthority: fresh }, 'site certificate issued')
  return 'issued'
}

/** At start and twice a day. Never throws: a site without its certificate is still a site. */
export async function startWebTls(): Promise<void> {
  const check = async () => {
    await ensureHubCert().catch((e) => logger.error({ audit: 'web-tls', err: (e as Error).message }, 'site certificate could not be made'))
    const own = await certIn(ownPem())
    if (own && daysLeft(own) <= WARN_BEFORE_DAYS) {
      logger.warn({ audit: 'web-tls', names: namesOf(own), daysLeft: daysLeft(own) }, 'the uploaded certificate is ending — upload the renewed one in Settings → System')
    }
  }
  await check()
  setInterval(() => void check(), CHECK_EVERY_MS).unref()
}

// ── A certificate from elsewhere ────────────────────────────────────────────────────────────────────

const CERT_BLOCK = /-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g
const KEY_BLOCK = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]+?-----END (?:[A-Z]+ )*PRIVATE KEY-----/

export type OwnCertProblem =
  | 'bad-name' | 'name-is-address' | 'no-certificate' | 'no-key' | 'key-encrypted' | 'key-mismatch'
  | 'weak-key' | 'expired' | 'not-yet-valid' | 'wrong-name' | 'broken-chain'

export type OwnCert = { pem: string; names: string[]; info: CertInfo; incomplete: boolean }

/**
 * Everything that can be wrong with an upload, found before nginx sees it. What comes back is written out anew from
 * the parsed objects, so nothing that merely sat in the file travels on.
 */
export function checkOwnCert(certText: string, keyText: string, name: string, now = Date.now()): OwnCert | { problem: OwnCertProblem } {
  const host = name.trim().toLowerCase().replace(/\.$/, '')
  if (isIP(host)) return { problem: 'name-is-address' }
  if (!HOST.test(host) || !host.includes('.')) return { problem: 'bad-name' }

  let chain: X509Certificate[]
  try {
    chain = (certText.match(CERT_BLOCK) ?? []).map((b) => new X509Certificate(b))
  } catch {
    return { problem: 'no-certificate' }
  }
  chain = chain.filter((c, i) => chain.findIndex((o) => o.fingerprint256 === c.fingerprint256) === i)
  if (chain.length === 0 || chain.length > MAX_CHAIN) return { problem: 'no-certificate' }

  const keyPem = KEY_BLOCK.exec(keyText)?.[0]
  if (!keyPem) return { problem: 'no-key' }
  if (/ENCRYPTED/.test(keyPem)) return { problem: 'key-encrypted' }
  let key: KeyObject
  try {
    key = createPrivateKey(keyPem)
  } catch {
    return { problem: 'no-key' }
  }

  const leaf = chain.find((c) => c.checkPrivateKey(key))
  if (!leaf) return { problem: 'key-mismatch' }
  if (key.asymmetricKeyType === 'rsa' && (key.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_RSA_BITS) return { problem: 'weak-key' }
  if (new Date(leaf.validTo).getTime() <= now) return { problem: 'expired' }
  if (new Date(leaf.validFrom).getTime() > now) return { problem: 'not-yet-valid' }
  if (!covers(leaf, host)) return { problem: 'wrong-name' }

  // leaf first, then each one's issuer: files come in every order, and nginx refuses all but this one
  const ordered = [leaf]
  const rest = chain.filter((c) => c !== leaf)
  while (rest.length > 0) {
    const last = ordered[ordered.length - 1]
    const i = rest.findIndex((c) => last.checkIssued(c))
    if (i < 0) break
    ordered.push(...rest.splice(i, 1))
  }
  if (rest.length > 0) return { problem: 'broken-chain' }

  return {
    pem: [...ordered.map((c) => c.toString().trim()), String(key.export({ type: 'pkcs8', format: 'pem' })).trim(), ''].join('\n'),
    names: [...new Set([host, ...namesOf(leaf).filter((n) => !isIP(n) && HOST.test(n.replace(/^\*\./, '')))])],
    info: info(leaf),
    // the leaf alone, signed by somebody else: a computer opens it, a phone often does not
    incomplete: ordered.length === 1 && !leaf.checkIssued(leaf),
  }
}

export async function saveOwnCert(c: OwnCert): Promise<void> {
  await put(ownNames(), `${c.names.join('\n')}\n`, 0o600)
  await put(ownPem(), c.pem, 0o600)
}

export async function removeOwnCert(): Promise<void> {
  await rm(ownPem(), { force: true })
  await rm(ownNames(), { force: true })
}

// ── What Settings shows ─────────────────────────────────────────────────────────────────────────────

export type WebTlsStatus = {
  /** the site is opened at the hub's own HTTPS; false — plain http, or a reverse proxy does it */
  serving: boolean
  hub: CertInfo | null
  /** SHA-256 of the authority: what an admin compares before trusting the file */
  caFingerprint: string | null
  own: (CertInfo & { host: string }) | null
}

export async function webTlsStatus(): Promise<WebTlsStatus> {
  const [ca, hub, own, names] = await Promise.all([
    certIn(caCrt()), certIn(hubPem()), certIn(ownPem()), readFile(ownNames(), 'utf8').catch(() => ''),
  ])
  return {
    serving: ownHttps() && hub !== null,
    hub: hub ? info(hub) : null,
    caFingerprint: ca ? ca.fingerprint256 : null,
    own: own ? { ...info(own), host: names.split('\n')[0] || namesOf(own)[0] || '' } : null,
  }
}

/** The authority's certificate, for a trust store. Public by nature; its key never leaves the folder. */
export const caFile = (): Promise<string | null> => readFile(caCrt(), 'utf8').catch(() => null)

/** openssl with its arguments as a list — no shell to read them a second time. */
function openssl(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn('openssl', args, { timeout: OPENSSL_TIMEOUT_MS })
    let out = ''
    let err = ''
    p.stdout.on('data', (d) => { out += String(d) })
    p.stderr.on('data', (d) => { err += String(d) })
    p.on('error', () => reject(new Error('openssl is not available')))
    p.on('close', (code) => (code === 0 ? resolve(out) : reject(new Error(err.trim().split('\n').pop() || `openssl ${args[0]} failed`))))
  })
}
