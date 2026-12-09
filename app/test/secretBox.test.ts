import { describe, test, expect } from 'vitest'
import { seal, open, sealFields, openFields, secretKey, canSealSecrets } from '@/lib/secretBox'

const env = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv
const KEY = env({ CMD_SECRET_KEY: Buffer.alloc(32, 7).toString('base64') })
const OTHER = env({ CMD_SECRET_KEY: Buffer.alloc(32, 9).toString('base64') })

describe('secrets in the database', () => {
  test('what is sealed comes back', () => {
    const sealed = seal('pve-token-secret', KEY)
    expect(sealed).not.toContain('pve-token-secret')
    expect(open(sealed, KEY)).toBe('pve-token-secret')
  })

  test('the same secret looks different every time', () => {
    expect(seal('x', KEY)).not.toBe(seal('x', KEY))
  })

  test('another key does not open it, and does not throw', () => {
    expect(open(seal('x', KEY), OTHER)).toBeNull()
  })

  test('changed bytes are refused, not half-decoded', () => {
    const sealed = seal('secret', KEY)
    const parts = sealed.split('.')
    parts[3] = Buffer.from('tampered').toString('base64url')
    expect(open(parts.join('.'), KEY)).toBeNull()
  })

  test('anything that is not ours reads as nothing', () => {
    expect(open('plain text', KEY)).toBeNull()
    expect(open('', KEY)).toBeNull()
    expect(open(null, KEY)).toBeNull()
  })

  test('fields travel as one object and empty ones are dropped', () => {
    const sealed = sealFields({ tokenId: 'root@pam!cmd', tokenSecret: 'abc', unused: '' }, KEY)
    expect(openFields(sealed, KEY)).toEqual({ tokenId: 'root@pam!cmd', tokenSecret: 'abc' })
    expect(sealFields({ a: '' }, KEY)).toBeNull()
    expect(openFields(null, KEY)).toEqual({})
  })

  test('an installation from before the key existed derives one from NEXTAUTH_SECRET', () => {
    const derived = env({ NEXTAUTH_SECRET: 'an-already-random-session-secret' })
    expect(canSealSecrets(derived)).toBe(true)
    expect(open(seal('x', derived), derived)).toBe('x')
    // and the two environments are not interchangeable
    expect(open(seal('x', derived), KEY)).toBeNull()
  })

  test('nothing to derive a key from is said plainly', () => {
    const bare = env({})
    expect(secretKey(bare)).toBeNull()
    expect(canSealSecrets(bare)).toBe(false)
    expect(() => seal('x', bare)).toThrow(/CMD_SECRET_KEY/)
    expect(open('v1.a.b.c', bare)).toBeNull()
  })

  test('a key that is set but malformed is an error, not a silent fallback', () => {
    expect(() => secretKey(env({ CMD_SECRET_KEY: 'too-short' }))).toThrow(/32 bytes/)
  })
})
