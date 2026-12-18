import { describe, test, expect, vi, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

// A server lets the web terminal in (agent/setup-terminal.sh → POST /api/agent/terminal). The agent is trusted
// with its own entry only: these tests hold the lines it must not cross.
vi.mock('@/lib/prisma', () => ({
  prisma: {
    terminalHost: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
  },
}))
const dir = mkdtempSync(path.join(tmpdir(), 'cmd-kh-'))
process.env.SSH_KNOWN_HOSTS = path.join(dir, 'known_hosts')

const { prisma } = await import('@/lib/prisma')
const db = (prisma as unknown as { terminalHost: Record<'findFirst' | 'findUnique' | 'create' | 'update', ReturnType<typeof vi.fn>> }).terminalHost
const { parseOffer, aliasFor, rememberHostKeys, registerAgentTerminal } = await import('@/lib/terminal/agentHost')

const ED = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl'

describe('what the agent sends', () => {
  test('the address falls back to the one the call came from, the port to 22, the user to root', () => {
    const { offer } = parseOffer({ hostKeys: [ED] }, '192.168.1.20')
    expect(offer).toMatchObject({ host: '192.168.1.20', port: 22, user: 'root' })
    expect(offer?.hostKeys).toEqual([{ type: 'ssh-ed25519', blob: ED.split(' ')[1] }])
  })

  test('no host key it can check — refused, so the first connection is never a blind trust', () => {
    expect(parseOffer({ hostKeys: [] }, '10.0.0.1').error).toMatch(/hostKeys/)
    expect(parseOffer({ hostKeys: ['ssh-dss AAAAB3NzaC1kc3MAAACBAP'] }, '10.0.0.1').error).toMatch(/hostKeys/)
  })

  test('a user, a port or an address that is not one is refused', () => {
    expect(parseOffer({ hostKeys: [ED], user: 'root; rm -rf /' }, '10.0.0.1').error).toMatch(/user/)
    expect(parseOffer({ hostKeys: [ED], port: 70000 }, '10.0.0.1').error).toMatch(/port/)
    expect(parseOffer({ hostKeys: [ED], host: 'a b' }).error).toMatch(/host/)
  })
})

test('the terminal name comes from the first label of the host name', () => {
  expect(aliasFor('Srv-01.lab.example')).toBe('srv-01')
  expect(aliasFor('_weird name')).toBe('weird-name')
})

describe('host keys', () => {
  test('written for an address nobody knows, never replaced for one already on file', () => {
    const file = path.join(dir, 'kh-a')
    expect(rememberHostKeys('10.0.0.5', 22, [{ type: 'ssh-ed25519', blob: 'AAAA1' }], file)).toBe('written')
    expect(rememberHostKeys('10.0.0.5', 22, [{ type: 'ssh-ed25519', blob: 'EVIL' }], file)).toBe('known')
    expect(readFileSync(file, 'utf8')).toBe('10.0.0.5 ssh-ed25519 AAAA1\n')
  })

  test('another port is another name, in the form OpenSSH writes it', () => {
    const file = path.join(dir, 'kh-b')
    writeFileSync(file, '10.0.0.6 ssh-ed25519 AAAA1\n')
    expect(rememberHostKeys('10.0.0.6', 2222, [{ type: 'ssh-ed25519', blob: 'AAAA2' }], file)).toBe('written')
    expect(readFileSync(file, 'utf8')).toContain('[10.0.0.6]:2222 ssh-ed25519 AAAA2')
  })
})

describe('registering', () => {
  const agent = { id: 'ag1', hostname: 'srv-01.lab' }
  const offer = { host: '10.0.0.9', port: 22, user: 'root', hostKeys: [{ type: 'ssh-ed25519', blob: 'AAAA9' }] }
  beforeEach(() => { for (const f of Object.values(db)) f.mockReset() })

  test('an address another machine already has is refused — a server cannot stand in front of it', async () => {
    db.findFirst.mockResolvedValue({ alias: 'gateway' })
    const r = await registerAgentTerminal(agent, offer)
    expect(r).toMatchObject({ ok: false, status: 409 })
    expect(db.create).not.toHaveBeenCalled()
    expect(db.update).not.toHaveBeenCalled()
  })

  test('the first time it gets a free name of its own; a taken name gets a number', async () => {
    db.findFirst.mockResolvedValue(null)
    db.findUnique.mockImplementation(async ({ where }: { where: { agentId?: string; alias?: string } }) =>
      where.agentId ? null : where.alias === 'srv-01' ? { id: 5 } : null)
    const r = await registerAgentTerminal(agent, offer)
    expect(r).toMatchObject({ ok: true, alias: 'srv-01-2' })
    expect(db.create.mock.calls[0][0].data).toMatchObject({ alias: 'srv-01-2', agentId: 'ag1', host: '10.0.0.9' })
  })

  test('again, it updates its own entry and keeps its name', async () => {
    db.findFirst.mockResolvedValue(null)
    db.findUnique.mockResolvedValue({ id: 7, alias: 'srv-01' })
    const r = await registerAgentTerminal(agent, { ...offer, port: 2200, host: '10.0.0.10' })
    expect(r).toMatchObject({ ok: true, alias: 'srv-01' })
    expect(db.update.mock.calls[0][0]).toMatchObject({ where: { id: 7 }, data: { port: 2200, host: '10.0.0.10' } })
    expect(db.create).not.toHaveBeenCalled()
  })
})
