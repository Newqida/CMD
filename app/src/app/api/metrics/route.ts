import { renderMetrics } from '@/lib/metrics'

// Prometheus scrape endpoint. Public (whitelisted in middleware.ts),
// no auth — Prometheus cannot do NextAuth cookies.
//
// Format: text/plain (Prometheus exposition format), not JSON.
//
// The Node.js runtime is required: prom-client uses process/perf_hooks/gc,
// which do not exist in the Edge runtime.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  return renderMetrics()
}
