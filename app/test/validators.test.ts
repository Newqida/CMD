// Input checks that guard something dangerous: firewall rules sent to the gateway, Docs paths,
// display names, the sign-in lock.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { checkRule } from '@/lib/firewallRules'
import { cleanDisplayName } from '@/lib/displayName'

describe('firewall rules', () => {
  it('fills defaults for a new rule', () => {
    expect(checkRule({ dport: '22', proto: 'tcp' }, false)).toEqual({
      data: { dport: '22', proto: 'tcp', srcIp: null, dstIp: null, comment: null, action: 'ACCEPT', priority: 100, enabled: true },
    })
  })
  it('returns only the fields present in an edit', () => {
    expect(checkRule({ enabled: false }, true)).toEqual({ data: { enabled: false } })
  })
  it.each([
    [{ srcIp: '10.0.0.256' }, /srcIp/],
    [{ dstIp: '10.0.0.0/33' }, /dstIp/],
    [{ dport: '0' }, /dport/],
    [{ dport: '65536' }, /dport/],
    [{ dport: '2000:1000' }, /dport/],
    [{ proto: 'gre' }, /proto/],
    [{ action: 'LOG' }, /action/],
    [{ comment: 'a"b' }, /comment/],
    [{ comment: 'x$(id)' }, /comment/],
    [{ comment: 'x'.repeat(201) }, /comment/],
    [{ priority: 1.5 }, /priority/],
  ])('refuses %j', (body, re) => {
    expect(checkRule(body, true).error).toMatch(re)
  })
  it('accepts comments in any language', () => {
    expect(checkRule({ comment: 'SSH для админа (офис) #2' }, true).error).toBeUndefined()
  })
})

describe('display names', () => {
  it('trims and limits', () => {
    expect(cleanDisplayName('  Anna  ')).toBe('Anna')
    expect(cleanDisplayName('')).toBeNull()
    expect(cleanDisplayName('x'.repeat(65))).toBeNull()
    expect(cleanDisplayName('a\u0000b')).toBeNull()
    expect(cleanDisplayName(42)).toBeNull()
  })
})

describe('Docs paths', () => {
  let root: string
  let d: typeof import('@/lib/docsFs')
  beforeAll(async () => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cmd-docs-')))
    fs.mkdirSync(path.join(root, 'notes'))
    fs.mkdirSync(path.join(root, 'Site'))
    fs.writeFileSync(path.join(root, 'Site', 'a.md'), 'hi')
    fs.symlinkSync('/etc', path.join(root, 'notes', 'evil'))
    vi.stubEnv('WIKI_FS_ROOT', root)
    vi.stubEnv('WIKI_FS_WRITABLE', 'notes')
    vi.resetModules()
    d = await import('@/lib/docsFs')
  })

  it('writable only inside the writable roots', () => {
    expect(d.isWritable('notes/x.md')).toBe(true)
    expect(d.isWritable('Site/a.md')).toBe(false)
    expect(d.isWritable('notes/../Site/a.md')).toBe(false)
    expect(d.isWritable('notes/.env')).toBe(false)
  })
  it('resolves inside the root and refuses escapes', async () => {
    await expect(d.resolveReal('Site/a.md')).resolves.toBe(path.join(root, 'Site', 'a.md'))
    await expect(d.resolveReal('notes/new/file.md')).resolves.toBe(path.join(root, 'notes', 'new', 'file.md'))
    await expect(d.resolveReal('../etc/passwd')).rejects.toThrow()
    await expect(d.resolveReal('Site/.git/config')).rejects.toThrow()
    await expect(d.resolveReal('notes/evil/passwd')).rejects.toThrow(/escapes/)
  })
})

describe('sign-in lock', () => {
  afterEach(() => { vi.useRealTimers() })

  async function fresh() {
    vi.resetModules()
    delete (globalThis as Record<string, unknown>).__cmdLoginGuard
    delete (globalThis as Record<string, unknown>).__cmdLoginTrusted
    return import('@/lib/loginGuard')
  }
  const fail = async (g: Awaited<ReturnType<typeof fresh>>, ip: string, user: string) => {
    const p = g.loginFailed(ip, user)
    await vi.advanceTimersByTimeAsync(1000)
    await p
  }

  it('takes the address only from X-Real-IP (set by cc-nginx)', async () => {
    const g = await fresh()
    expect(g.clientIp({ 'x-real-ip': '203.0.113.5', 'x-forwarded-for': '6.6.6.6', 'cf-connecting-ip': '7.7.7.7' })).toBe('203.0.113.5')
    expect(g.clientIp({ 'x-forwarded-for': '6.6.6.6' })).toBe('unknown')
  })

  it('locks an address after 5 failures and clears on success', async () => {
    vi.useFakeTimers()
    const g = await fresh()
    for (let i = 0; i < 4; i++) await fail(g, '198.51.100.1', `u${i}`)
    expect(g.lockedFor('198.51.100.1', 'other')).toBe(0)
    await fail(g, '198.51.100.1', 'u4')
    expect(g.lockedFor('198.51.100.1', 'other')).toBeGreaterThan(0)
    g.loginSucceeded('198.51.100.1', 'other')
    expect(g.lockedFor('198.51.100.1', 'other')).toBe(0)
  })

  it('locks a login name tried from many addresses', async () => {
    vi.useFakeTimers()
    const g = await fresh()
    for (let i = 0; i < 15; i++) await fail(g, `198.51.100.${i + 10}`, 'admin')
    expect(g.lockedFor('203.0.113.99', 'ADMIN')).toBeGreaterThan(0)
    expect(g.lockedFor('203.0.113.99', 'someone')).toBe(0)
  })

  it('a name lock does not block the address the user recently signed in from', async () => {
    vi.useFakeTimers()
    const g = await fresh()
    g.loginSucceeded('10.0.0.50', 'admin')
    for (let i = 0; i < 15; i++) await fail(g, `198.51.100.${i + 10}`, 'admin')
    expect(g.lockedFor('10.0.0.50', 'admin')).toBe(0)
    expect(g.lockedFor('203.0.113.99', 'admin')).toBeGreaterThan(0)
  })
})
