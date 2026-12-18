import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { renderMetrics } from '@/lib/metrics'

// Prometheus scrape endpoint. No session (whitelisted in proxy.ts) — Prometheus cannot do NextAuth cookies.
// nginx lets it through from private networks only (nginx/conf.d/app.conf). With CMD_METRICS_TOKEN set,
// Prometheus also has to send `Authorization: Bearer <token>` (the job's `authorization:` block): for a site
// whose reverse proxy does not pass the visitor's address on, where nginx cannot tell outside from inside.
//
// Format: text/plain (Prometheus exposition format), not JSON.
//
// The Node.js runtime is required: prom-client uses process/perf_hooks/gc,
// which do not exist in the Edge runtime.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function allowed(req: NextRequest): boolean {
  const want = process.env.CMD_METRICS_TOKEN
  if (!want) return true
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  const a = Buffer.from(want), b = Buffer.from(got)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(req: NextRequest) {
  if (!allowed(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  return renderMetrics()
}
