// Sealing a source's password to the collector that will use it.
//
// Every other secret in the database is sealed with the hub's own key (lib/secretBox.ts), because the hub itself
// has to use it. This one the hub never uses: it is typed on the site's page, sealed here to the public key of that
// site's collector, and can only be opened there (agent/sources.go). A copy of the database, the hub's keys
// included, does not give these passwords away.
//
// X25519 with a key made for this one message, HKDF-SHA256, AES-256-GCM. The address, the kind and the user name are
// bound in, so a row edited to point elsewhere does not carry its password along.

import { createCipheriv, createHash, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from 'crypto'

const KEY_INFO = 'cmd-source-v1'

export interface SourceSecret { password: string; privPassword?: string; authProtocol?: string; /** snmp v2c: the community that may change ports */ writePassword?: string }
export interface SealFor { id: string; kind: string; address: string; username: string }

/** The raw 32 bytes of a collector's public key as it sends them, or null when it is not one. */
export function sourcePublicKey(v: unknown): Buffer | null {
  if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(v)) return null
  const raw = Buffer.from(v, 'base64url')
  return raw.length === 32 ? raw : null
}

export const sourceKeyId = (pub: Buffer): string => createHash('sha256').update(pub).digest('hex').slice(0, 16)

/** Whether a stored secret was sealed to this very key: a collector enrolled afresh has another one. */
export function sealedFor(sealed: string | null, publicKey: string | null): boolean {
  const pub = sourcePublicKey(publicKey)
  return Boolean(sealed && pub && sealed.split('.')[1] === sourceKeyId(pub))
}

export function sealForCollector(secret: SourceSecret, publicKey: string, to: SealFor): string {
  const pub = sourcePublicKey(publicKey)
  if (!pub) throw new Error('the collector has no usable key')
  const peer = createPublicKey({ key: { kty: 'OKP', crv: 'X25519', x: pub.toString('base64url') }, format: 'jwk' })
  const own = generateKeyPairSync('x25519')
  const ephemeral = Buffer.from(own.publicKey.export({ format: 'jwk' }).x as string, 'base64url')
  const shared = diffieHellman({ privateKey: own.privateKey, publicKey: peer })
  const key = Buffer.from(hkdfSync('sha256', shared, Buffer.concat([ephemeral, pub]), Buffer.from(KEY_INFO), 32))
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from([to.id, to.kind, to.address, to.username].join('\n')))
  const data = Buffer.concat([c.update(JSON.stringify(secret), 'utf8'), c.final(), c.getAuthTag()])
  return ['x1', sourceKeyId(pub), ...[ephemeral, iv, data].map((b) => b.toString('base64url'))].join('.')
}
