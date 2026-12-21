import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { execFileSync } from 'child_process'
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { X509Certificate } from 'crypto'
import { tmpdir } from 'os'
import { join } from 'path'

// HTTPS of the site: what the hub signs for itself, and what an upload must not get past.
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
const { ensureHubCert, checkOwnCert, saveOwnCert, removeOwnCert, webTlsStatus, wantedNames } = await import('@/lib/webTls')
const { ownHttps, agentHubUrl } = await import('@/lib/hubUrl')

const hasOpenssl = (() => {
  try { execFileSync('openssl', ['version'], { stdio: 'ignore' }); return true } catch { return false }
})()

const ENV = ['CMD_WEB_TLS_DIR', 'NEXTAUTH_URL', 'CMD_WEB_NAMES', 'CMD_HTTP_URL', 'CMD_HTTPS_PORT', 'CMD_VPN_ENDPOINT'] as const
let dir = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cmd-webtls-'))
  for (const k of ENV) delete process.env[k]
  process.env.CMD_WEB_TLS_DIR = dir
  process.env.NEXTAUTH_URL = 'https://192.168.50.10:48443'
  process.env.CMD_WEB_NAMES = 'hub-box,hub-box.local,10.0.0.9'
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const ssl = (...a: string[]) => execFileSync('openssl', a, { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
const at = (f: string) => join(dir, f)
const read = (f: string) => readFileSync(at(f), 'utf8')
const live = () => new X509Certificate(read('live/hub.pem'))

/** a certificate somebody else would have issued: root → intermediate → site */
function foreign(san = 'DNS:cmd.firma.pl,DNS:*.lab.firma.pl', days = '90') {
  const mk = (n: string) => ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', at(n))
  mk('r.key'); mk('i.key'); mk('s.key')
  ssl('req', '-new', '-x509', '-key', at('r.key'), '-subj', '/O=Root', '-days', '900', '-out', at('r.crt'))
  writeFileSync(at('i.ext'), 'basicConstraints=critical,CA:TRUE\n')
  ssl('req', '-new', '-key', at('i.key'), '-subj', '/O=Issuer', '-out', at('i.csr'))
  ssl('x509', '-req', '-in', at('i.csr'), '-CA', at('r.crt'), '-CAkey', at('r.key'), '-set_serial', '2', '-days', '800', '-extfile', at('i.ext'), '-out', at('i.crt'))
  writeFileSync(at('s.ext'), `subjectAltName=${san}\n`)
  ssl('req', '-new', '-key', at('s.key'), '-subj', '/CN=x', '-out', at('s.csr'))
  ssl('x509', '-req', '-in', at('s.csr'), '-CA', at('i.crt'), '-CAkey', at('i.key'), '-set_serial', '3', '-days', days, '-extfile', at('s.ext'), '-out', at('s.crt'))
  return { site: read('s.crt'), mid: read('i.crt'), root: read('r.crt'), key: read('s.key') }
}

describe('the address of the site', () => {
  test('its own HTTPS is told from a reverse proxy and from plain http', () => {
    expect(ownHttps()).toBe(true)
    process.env.NEXTAUTH_URL = 'https://cmd.example.com'
    expect(ownHttps()).toBe(false)
    process.env.NEXTAUTH_URL = 'http://192.168.50.10:48000'
    expect(ownHttps()).toBe(false)
  })

  test('servers join at the plain address when there is one', () => {
    expect(agentHubUrl()).toBe('https://192.168.50.10:48443')
    process.env.CMD_HTTP_URL = 'http://192.168.50.10:48000/'
    expect(agentHubUrl()).toBe('http://192.168.50.10:48000')
  })

  test('only names and addresses get into a certificate', () => {
    process.env.CMD_WEB_NAMES = 'ok.lan, ,a b;rm, ../x,DNS:evil,10.0.0.9'
    expect(wantedNames()).toEqual(expect.arrayContaining(['192.168.50.10', 'ok.lan', '10.0.0.9', 'localhost']))
    expect(wantedNames().some((n) => /[^a-z0-9.-]/.test(n))).toBe(false)
  })
})

describe.runIf(hasOpenssl)('the certificate the hub makes for itself', () => {
  test('covers every address, is trusted through its authority, and is not made again', async () => {
    expect(await ensureHubCert()).toBe('issued')
    const c = live()
    for (const ip of ['192.168.50.10', '10.0.0.9', '127.0.0.1']) expect(c.checkIP(ip)).toBeTruthy()
    for (const n of ['hub-box', 'hub-box.local', 'localhost']) expect(c.checkHost(n)).toBeTruthy()
    expect(ssl('verify', '-CAfile', at('ca/ca.crt'), at('live/hub.pem'))).toContain('OK')
    expect(statSync(at('ca/ca.key')).mode & 0o077).toBe(0)
    expect(statSync(at('live/hub.pem')).mode & 0o077).toBe(0)
    expect(await ensureHubCert()).toBe('kept')
    expect(live().serialNumber).toBe(c.serialNumber)
  })

  test('its authority can vouch for no site on the internet, even in the hands of a thief', async () => {
    await ensureHubCert()
    ssl('ecparam', '-name', 'prime256v1', '-genkey', '-noout', '-out', at('t.key'))
    ssl('req', '-new', '-key', at('t.key'), '-subj', '/CN=bank', '-out', at('t.csr'))
    for (const san of ['DNS:bank.example.com', 'IP:8.8.8.8']) {
      writeFileSync(at('t.ext'), `subjectAltName=${san}\n`)
      ssl('x509', '-req', '-in', at('t.csr'), '-CA', at('ca/ca.crt'), '-CAkey', at('ca/ca.key'), '-set_serial', '9', '-days', '9', '-extfile', at('t.ext'), '-out', at('t.crt'))
      expect(() => ssl('verify', '-CAfile', at('ca/ca.crt'), at('t.crt'))).toThrow()
    }
  })

  test('a new private address means a new certificate and the same authority', async () => {
    await ensureHubCert()
    const ca = read('ca/ca.crt')
    process.env.CMD_WEB_NAMES += ',172.20.0.4'
    expect(await ensureHubCert()).toBe('issued')
    expect(live().checkIP('172.20.0.4')).toBeTruthy()
    expect(read('ca/ca.crt')).toBe(ca)
  })

  test('a secondary name the authority may not sign is left out, once, and does not cost the rest', async () => {
    await ensureHubCert()
    const ca = read('ca/ca.crt')
    process.env.CMD_WEB_NAMES += ',cmd.example.com'
    expect(await ensureHubCert()).toBe('issued')
    expect(live().checkHost('cmd.example.com')).toBeUndefined()
    expect(live().checkIP('192.168.50.10')).toBeTruthy()
    expect(read('ca/ca.crt')).toBe(ca)
    expect(await ensureHubCert()).toBe('kept')
  })

  test('a site that moved to such a name gets a new authority: without it nothing would open', async () => {
    await ensureHubCert()
    const ca = read('ca/ca.crt')
    process.env.NEXTAUTH_URL = 'https://cmd.example.com:48443'
    expect(await ensureHubCert()).toBe('issued')
    expect(live().checkHost('cmd.example.com')).toBeTruthy()
    expect(read('ca/ca.crt')).not.toBe(ca)
  })

  test('a folder that cannot be written leaves HTTPS off and the hub running', async () => {
    process.env.CMD_WEB_TLS_DIR = '/proc/nowhere'
    expect(await ensureHubCert()).toBe('off')
    chmodSync(dir, 0o700)
  })
})

describe.runIf(hasOpenssl)('a certificate from elsewhere', () => {
  test('is put in order, whatever order the file had', () => {
    const f = foreign()
    const r = checkOwnCert(`junk; include /etc/passwd;\n${f.root}${f.mid}${f.site}${f.site}`, f.key, ' CMD.firma.pl ')
    if ('problem' in r) throw new Error(r.problem)
    const certs = r.pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
    expect(certs.map((c) => new X509Certificate(c).fingerprint256)).toEqual([f.site, f.mid, f.root].map((c) => new X509Certificate(c).fingerprint256))
    expect(r.pem).not.toContain('junk')
    expect(r.names).toEqual(['cmd.firma.pl', '*.lab.firma.pl'])
    expect(r.incomplete).toBe(false)
  })

  test('says so when the intermediate is missing', () => {
    const f = foreign()
    expect(checkOwnCert(f.site, f.key, 'cmd.firma.pl')).toMatchObject({ incomplete: true })
  })

  test('is refused with the reason', () => {
    const f = foreign()
    const p = (c: string, k: string, n: string, now?: number) => {
      const r = checkOwnCert(c, k, n, now)
      return 'problem' in r ? r.problem : 'accepted'
    }
    expect(p(f.site, f.key, 'other.pl')).toBe('wrong-name')
    expect(p(f.site, f.key, '192.168.50.10')).toBe('name-is-address')
    expect(p(f.site, f.key, 'a b.pl; }')).toBe('bad-name')
    expect(p(f.site, read('i.key'), 'cmd.firma.pl')).toBe('key-mismatch')
    expect(p('nothing', f.key, 'cmd.firma.pl')).toBe('no-certificate')
    expect(p(f.site, 'nothing', 'cmd.firma.pl')).toBe('no-key')
    expect(p(f.site, f.key, 'cmd.firma.pl', Date.now() + 91 * 86_400_000)).toBe('expired')
    expect(p(f.site, f.key, 'cmd.firma.pl', Date.now() - 86_400_000)).toBe('not-yet-valid')
    ssl('pkey', '-in', at('s.key'), '-aes256', '-passout', 'pass:x', '-out', at('enc.key'))
    expect(p(f.site, read('enc.key'), 'cmd.firma.pl')).toBe('key-encrypted')
    ssl('req', '-new', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', at('z.key'), '-subj', '/O=Stranger', '-days', '9', '-out', at('z.crt'))
    expect(p(f.site + read('z.crt'), f.key, 'cmd.firma.pl')).toBe('broken-chain')
  })

  test('is stored beside the hub\'s own and goes without a trace', async () => {
    await ensureHubCert()
    const f = foreign()
    const r = checkOwnCert(f.site + f.mid, f.key, 'cmd.firma.pl')
    if ('problem' in r) throw new Error(r.problem)
    await saveOwnCert(r)
    expect(await webTlsStatus()).toMatchObject({ serving: true, own: { host: 'cmd.firma.pl', issuer: 'Issuer' } })
    expect(statSync(at('live/own.pem')).mode & 0o077).toBe(0)
    await removeOwnCert()
    expect((await webTlsStatus()).own).toBeNull()
    expect((await webTlsStatus()).hub).not.toBeNull()
  })
})
