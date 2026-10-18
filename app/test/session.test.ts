// The JWT says who signed in; the role and whether the account still exists come from the database,
// so deleting a user, changing the role or the password ends the old rights at once (not after 30 days).
import { describe, it, expect, vi, beforeEach } from 'vitest'

const users = new Map<string, { role: string; passwordHash: string }>()
vi.mock('@/lib/prisma', () => ({ prisma: { user: {
  findUnique: async ({ where }: { where: { id: string } }) => users.get(where.id) ?? null,
} } }))
import { authOptions, forgetAccount } from '@/lib/auth'
import { createHash } from 'node:crypto'

const stamp = (h: string) => createHash('sha256').update(h).digest('hex').slice(0, 16)
const jwt = authOptions.callbacks!.jwt!
const session = authOptions.callbacks!.session!
const run = async (token: Record<string, unknown>) => {
  const t = await jwt({ token, user: undefined, account: null } as never)
  return session({ session: { user: { name: 'u' }, expires: 'x' }, token: t } as never) as unknown as Promise<{ user?: { role?: string } }>
}

describe('session after account changes', () => {
  beforeEach(() => { users.clear(); forgetAccount('u1') })

  it('keeps a valid account with its current role', async () => {
    users.set('u1', { role: 'admin', passwordHash: 'h1' })
    expect((await run({ userId: 'u1', role: 'admin', pw: stamp('h1') })).user?.role).toBe('admin')
  })

  it('applies a lowered role at once', async () => {
    users.set('u1', { role: 'viewer', passwordHash: 'h1' })
    expect((await run({ userId: 'u1', role: 'admin', pw: stamp('h1') })).user?.role).toBe('viewer')
  })

  it('empties the session of a deleted account', async () => {
    expect((await run({ userId: 'u1', role: 'admin', pw: stamp('h1') })).user).toBeUndefined()
  })

  it('ends sessions issued before a password change, and tokens without the stamp', async () => {
    users.set('u1', { role: 'admin', passwordHash: 'h2' })
    expect((await run({ userId: 'u1', role: 'admin', pw: stamp('h1') })).user).toBeUndefined()
    forgetAccount('u1')
    expect((await run({ userId: 'u1', role: 'admin' })).user).toBeUndefined()
  })
})
