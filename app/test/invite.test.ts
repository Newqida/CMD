// One invite link creates one account, even when two accepts arrive at the same moment: the invite is claimed
// atomically, so the second accept gets a clean 404 instead of failing on the unique email.
import { it, expect, vi } from 'vitest'

const invite = { id: 1, token: 't', email: 'dummy@example.com', role: 'editor', usedAt: null as Date | null, expiresAt: new Date(Date.now() + 3600e3), createdBy: 'a' }
const created: string[] = []
const tx = {
  invite: {
    // the conditional claim is atomic in Postgres; here the check and the write happen in one step
    updateMany: async ({ where, data }: { where: { usedAt: null }; data: { usedAt: Date } }) => {
      if (invite.usedAt !== where.usedAt) return { count: 0 }
      invite.usedAt = data.usedAt
      return { count: 1 }
    },
    update: async () => invite,
  },
  user: { create: async ({ data }: { data: { username: string } }) => { created.push(data.username); return { id: data.username, username: data.username } } },
}
vi.mock('@/lib/prisma', () => ({ prisma: {
  // a read returns the row as it was when the query ran, then the network takes a moment
  invite: { findUnique: async () => { const row = { ...invite }; await new Promise((r) => setTimeout(r, 20)); return row } },
  user: { findFirst: async () => null },
  $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx),
} }))
import { POST } from '@/app/api/invite/[token]/route'

const accept = (username: string) =>
  POST(new Request('http://x/api/invite/t', { method: 'POST', body: JSON.stringify({ username, password: 'dummy-pass-123' }) }) as never, { params: Promise.resolve({ token: 't' }) })

it('two concurrent accepts of one invite create one account', async () => {
  const res = await Promise.all([accept('usera'), accept('userb')])
  expect(res.map((r) => r.status).sort()).toEqual([200, 404])
  expect(created).toHaveLength(1)
})
