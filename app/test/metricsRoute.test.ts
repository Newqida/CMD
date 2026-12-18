// /api/metrics without a session: nginx limits it to private networks; CMD_METRICS_TOKEN, when set, adds a
// Bearer check in the route itself (S10 of the 2026-12-18 review).
import { describe, it, expect, vi, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/metrics', () => ({ renderMetrics: () => new Response('cmd_up 1\n', { status: 200 }) }))

const call = async (auth?: string) => {
  const { GET } = await import('@/app/api/metrics/route')
  return GET(new NextRequest('http://cmd.example/api/metrics', { headers: auth ? { authorization: auth } : {} }))
}

describe('/api/metrics', () => {
  afterEach(() => { delete process.env.CMD_METRICS_TOKEN })

  it('answers without a token when none is configured', async () => {
    expect((await call()).status).toBe(200)
  })
  it('with a token configured, refuses a request without it or with a wrong one', async () => {
    process.env.CMD_METRICS_TOKEN = 'metrics-secret-123'
    expect((await call()).status).toBe(401)
    expect((await call('Bearer nope')).status).toBe(401)
  })
  it('with a token configured, answers the right Bearer', async () => {
    process.env.CMD_METRICS_TOKEN = 'metrics-secret-123'
    expect((await call('Bearer metrics-secret-123')).status).toBe(200)
  })
})
