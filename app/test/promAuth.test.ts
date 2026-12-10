import { describe, test, expect } from 'vitest'
import { pickAuth } from '@/lib/collect/prom'

// The one rule that was wrong on 10 December and blanked the whole live site: a stored connection without
// a login must not cancel the credentials from .env.
describe('which login a collector knocks with', () => {
  const env = { username: 'cmd', password: 'from-env' }
  const stored = { username: 'site', password: 'from-connection' }

  test('a stored login wins — that is why it was typed', () => {
    expect(pickAuth(stored, env)).toEqual(stored)
  })

  test('no stored connection at all — the environment answers', () => {
    expect(pickAuth(undefined, env)).toEqual(env)
  })

  test('a stored connection with no login does not cancel the environment', () => {
    expect(pickAuth(undefined, env)).toEqual(env)
    expect(pickAuth({ username: '', password: '' }, env)).toEqual(env)
    expect(pickAuth({ username: 'site', password: '' }, env)).toEqual(env)
    expect(pickAuth({ username: '', password: 'x' }, env)).toEqual(env)
  })

  test('nothing anywhere means no login, not an empty one', () => {
    expect(pickAuth(undefined, undefined)).toBeUndefined()
    expect(pickAuth({ username: '', password: '' }, undefined)).toBeUndefined()
  })
})
