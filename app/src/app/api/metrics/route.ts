import { renderMetrics } from '@/lib/metrics'

// Prometheus scrape endpoint. Публичный (whitelisted в middleware.ts),
// без auth — Prometheus не умеет в NextAuth-cookie.
//
// Формат: text/plain (Prometheus exposition format), не JSON.
//
// Node.js runtime обязателен: prom-client использует process/perf_hooks/gc,
// которых нет в Edge runtime.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  return renderMetrics()
}
