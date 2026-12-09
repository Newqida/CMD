// Secrets that live in the database: connection tokens and passwords.
//
// A row in `connections` holds the address openly — it is useful in a log and harmless — and everything that
// grants access in `secret`, sealed with AES-256-GCM. Someone who gets a dump of the database alone gets
// nothing from it; the key never leaves the environment of the running app.
//
// The key is CMD_SECRET_KEY (32 bytes, base64 or hex). An installation from before this existed has no such
// variable, so the key is derived from NEXTAUTH_SECRET instead — it is of the same nature, already random and
// already required. Changing either makes the stored secrets unreadable, which is why both are written once by
// the installer and never rotated behind the user's back.

import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto'

const ALG = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16

function keyBytes(raw: string): Buffer | null {
  const b64 = /^[A-Za-z0-9+/=]+$/.test(raw) ? Buffer.from(raw, 'base64') : null
  if (b64 && b64.length === 32) return b64
  const hex = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : null
  if (hex) return hex
  return null
}

/** The key this installation seals secrets with, or null when the environment has nothing to derive it from. */
export function secretKey(env: NodeJS.ProcessEnv = process.env): Buffer | null {
  const explicit = (env.CMD_SECRET_KEY ?? '').trim()
  if (explicit) {
    const k = keyBytes(explicit)
    if (k) return k
    // a key that is set but unusable is a mistake worth saying out loud, not working around
    throw new Error('CMD_SECRET_KEY must be 32 bytes, base64 or hex')
  }
  const fallback = (env.NEXTAUTH_SECRET ?? '').trim()
  if (!fallback) return null
  return Buffer.from(hkdfSync('sha256', Buffer.from(fallback, 'utf8'), Buffer.alloc(0), Buffer.from('cmd-connection-secrets'), 32))
}

export function canSealSecrets(env: NodeJS.ProcessEnv = process.env): boolean {
  return secretKey(env) !== null
}

/** Seals a value for the database. The result is `v1.<iv>.<tag>.<data>`, all base64url. */
export function seal(plain: string, env: NodeJS.ProcessEnv = process.env): string {
  const key = secretKey(env)
  if (!key) throw new Error('no CMD_SECRET_KEY or NEXTAUTH_SECRET: nothing to seal secrets with')
  const iv = randomBytes(IV_BYTES)
  const c = createCipheriv(ALG, key, iv)
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()])
  const tag = c.getAuthTag()
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), data.toString('base64url')].join('.')
}

/** Opens what seal() wrote. Returns null for anything it did not write, or that was tampered with. */
export function open(sealed: string | null | undefined, env: NodeJS.ProcessEnv = process.env): string | null {
  if (!sealed) return null
  const parts = sealed.split('.')
  if (parts.length !== 4 || parts[0] !== 'v1') return null
  const key = secretKey(env)
  if (!key) return null
  try {
    const iv = Buffer.from(parts[1], 'base64url')
    const tag = Buffer.from(parts[2], 'base64url')
    const data = Buffer.from(parts[3], 'base64url')
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) return null
    const d = createDecipheriv(ALG, key, iv)
    d.setAuthTag(tag)
    return Buffer.concat([d.update(data), d.final()]).toString('utf8')
  } catch {
    return null   // wrong key or changed bytes: the secret is simply not readable
  }
}

/** A connection's secret fields as they are kept: a small object, sealed as one JSON string. */
export type SecretFields = Record<string, string>

export function sealFields(fields: SecretFields, env: NodeJS.ProcessEnv = process.env): string | null {
  const clean = Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === 'string' && v !== ''))
  return Object.keys(clean).length === 0 ? null : seal(JSON.stringify(clean), env)
}

export function openFields(sealed: string | null | undefined, env: NodeJS.ProcessEnv = process.env): SecretFields {
  const raw = open(sealed, env)
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as SecretFields
  } catch {
    return {}
  }
}
