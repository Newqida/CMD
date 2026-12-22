// What the proxy (src/proxy.ts, the middleware before Next 16) lets through without a session. The decision must not depend on the Host header
// (the client sets it), and demo mode is asked from the app itself, never from the request origin.
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const getToken = vi.fn()
vi.mock('next-auth/jwt', () => ({ getToken: (...a: unknown[]) => getToken(...a) }))

type Mw = (req: NextRequest) => Promise<Response>

async function load(demo: boolean): Promise<{ mw: Mw; fetchMock: ReturnType<typeof vi.fn> }> {
  vi.resetModules()   // the demo flag is cached per module instance
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ enabled: demo })))
  vi.stubGlobal('fetch', fetchMock)
  const mod = await import('@/proxy')
  return { mw: mod.default as Mw, fetchMock }
}

const req = (path: string, init: { method?: string; host?: string } = {}) =>
  new NextRequest(`http://cmd.example${path}`, { method: init.method ?? 'GET', headers: init.host ? { host: init.host } : {} })

const passed = (res: Response) => res.headers.get('x-middleware-next') === '1'
// refused without a session: pages go to /login, API calls get a plain 401
const toLogin = (res: Response) => res.status === 401 || (res.status === 307 && (res.headers.get('location') ?? '').includes('/login'))

describe('proxy without a session', () => {
  beforeEach(() => { getToken.mockResolvedValue(null) })

  it('opens login, health, config and metrics', async () => {
    const { mw } = await load(false)
    for (const p of ['/login', '/api/health', '/api/config/demo-mode', '/api/metrics', '/api/auth/csrf']) {
      expect(passed(await mw(req(p))), p).toBe(true)
    }
  })

  it('does not treat Host: localhost as an internal client', async () => {
    const { mw } = await load(false)
    for (const p of ['/api/hardware/fan-speed', '/api/alerts/rules', '/api/backups', '/api/sync/snapshot', '/api/agg/all']) {
      expect(toLogin(await mw(req(p, { host: 'localhost' }))), p).toBe(true)
      expect(toLogin(await mw(req(p, { host: '127.0.0.1' }))), p).toBe(true)
    }
  })

  it('lets the machine calls reach their handlers, which check their own secret', async () => {
    const { mw } = await load(false)
    expect(passed(await mw(req('/api/sync/snapshot', { method: 'POST' })))).toBe(true)
    expect(passed(await mw(req('/api/sync/terminal')))).toBe(true)
  })

  // Every route an agent calls has to be in that list, or it answers "sign-in required" to a machine that
  // has no session and never will. This is written down as a test because two of them were missing and the
  // collector's device report had been silently refused since it was written.
  it('lets every route an agent calls through to its own check', async () => {
    const { mw } = await load(false)
    for (const p of ['/api/agent/enrol', '/api/agent/snapshot', '/api/agent/cert', '/api/agent/events', '/api/agent/disks',
                     '/api/agent/devices', '/api/agent/power']) {
      expect(passed(await mw(req(p, { method: 'POST' })))).toBe(true)
    }
    // the poll for a waiting power request, and the sub-request nginx makes before remote-write
    expect(passed(await mw(req('/api/agent/power')))).toBe(true)
    expect(passed(await mw(req('/api/agent/authz')))).toBe(true)
  })

  it('does not open an agent route to a method it does not have', async () => {
    const { mw } = await load(false)
    // reading a snapshot back is not something an agent does: a GET here must meet the session wall
    expect(toLogin(await mw(req('/api/agent/snapshot')))).toBe(true)
    expect(toLogin(await mw(req('/api/agent/devices')))).toBe(true)
  })

  it('allows changing requests only for sign-in and invitations', async () => {
    const { mw } = await load(false)
    expect(passed(await mw(req('/api/auth/callback/credentials', { method: 'POST' })))).toBe(true)
    expect(passed(await mw(req('/api/invite/abc', { method: 'POST' })))).toBe(true)
    expect(toLogin(await mw(req('/api/health', { method: 'POST' })))).toBe(true)
    expect(toLogin(await mw(req('/api/config/demo-mode', { method: 'POST' })))).toBe(true)
  })

  it('does not match look-alike paths', async () => {
    const { mw } = await load(false)
    expect(toLogin(await mw(req('/api/healthz')))).toBe(true)
    expect(toLogin(await mw(req('/api/configuration')))).toBe(true)
  })
})

describe('proxy in demo mode', () => {
  beforeEach(() => { getToken.mockResolvedValue(null) })

  it('serves read-only pages without login, but not sensitive sections or changes', async () => {
    const { mw } = await load(true)
    expect(passed(await mw(req('/api/agg/all')))).toBe(true)
    expect(passed(await mw(req('/infrastructure')))).toBe(true)
    expect(toLogin(await mw(req('/api/docs/tree')))).toBe(true)
    expect(toLogin(await mw(req('/settings')))).toBe(true)
    expect(toLogin(await mw(req('/api/articles', { method: 'POST' })))).toBe(true)
  })

  it('asks the app itself for the demo flag, whatever the Host header says', async () => {
    const { mw, fetchMock } = await load(true)
    await mw(req('/api/agg/all', { host: 'evil.example' }))
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/api\/config\/demo-mode$/)
  })
})

describe('proxy with a session', () => {
  it('passes any page', async () => {
    getToken.mockResolvedValue({ sub: 'u1', role: 'viewer' })
    const { mw } = await load(false)
    expect(passed(await mw(req('/api/agg/all')))).toBe(true)
    expect(passed(await mw(req('/settings')))).toBe(true)
  })
})

// Changing requests from another origin (even a sibling subdomain, which SameSite=Lax lets through)
describe('proxy against cross-origin requests', () => {
  beforeEach(() => { getToken.mockResolvedValue({ name: 'u', role: 'admin', userId: 'u1' }) })
  const post = (headers: Record<string, string>) =>
    new NextRequest('http://cmd.example/api/scripts/run', { method: 'POST', headers: { host: 'cmd.example', ...headers } })

  it('refuses a POST from another site or a sibling subdomain', async () => {
    const { mw } = await load(false)
    expect((await mw(post({ 'sec-fetch-site': 'cross-site' }))).status).toBe(403)
    expect((await mw(post({ 'sec-fetch-site': 'same-site' }))).status).toBe(403)
    expect((await mw(post({ origin: 'https://panel.example' }))).status).toBe(403)
    expect((await mw(post({ origin: 'null' }))).status).toBe(403)
  })

  it('lets same-origin requests and clients without browser headers through', async () => {
    const { mw } = await load(false)
    expect(passed(await mw(post({ 'sec-fetch-site': 'same-origin' })))).toBe(true)
    expect(passed(await mw(post({ origin: 'http://cmd.example:28808' })))).toBe(true)
    expect(passed(await mw(post({})))).toBe(true)
  })

  it('does not block machine calls or reads', async () => {
    const { mw } = await load(false)
    expect(passed(await mw(new NextRequest('http://cmd.example/api/sync/snapshot', { method: 'POST', headers: { origin: 'https://x.example' } })))).toBe(true)
    expect(passed(await mw(new NextRequest('http://cmd.example/api/site/status', { headers: { 'sec-fetch-site': 'cross-site' } })))).toBe(true)
  })

  it('sends a revoked session to the login page', async () => {
    getToken.mockResolvedValue({ name: 'u', role: 'admin', userId: 'u1', revoked: true })
    const { mw } = await load(false)
    expect(toLogin(await mw(req('/settings')))).toBe(true)
  })
})
