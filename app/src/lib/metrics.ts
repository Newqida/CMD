// Prometheus exporter for cc-app.
//
// Exposes:
//   - Node.js process metrics (CPU, RAM, GC, event loop lag) — collectDefaultMetrics
//   - cmd_http_request_duration_seconds{method,route,status} — Histogram
//   - cmd_http_requests_total{method,route,status}           — Counter
//   - cmd_proxmox_request_duration_seconds{endpoint,status}  — Histogram (axios interceptor)
//   - cmd_prometheus_query_duration_seconds{kind,status}     — Histogram (axios interceptor)
//
// Singleton Registry through a `globalThis` guard — otherwise hot reload / duplicate imports
// in Next.js dev mode register twice and prom-client throws.
//
// Usage in route handlers: `export const GET = withMetrics('/api/foo', handler)`.

import { Registry, collectDefaultMetrics, Counter, Gauge, Histogram } from 'prom-client'
import type { NextRequest } from 'next/server'
import { NextResponse } from 'next/server'

const GLOBAL_KEY = '__cmd_metrics_registry__'

interface MetricsBundle {
  registry:                Registry
  httpDuration:            Histogram<'method' | 'route' | 'status'>
  httpTotal:               Counter<'method' | 'route' | 'status'>
  proxmoxDuration:         Histogram<'endpoint' | 'status'>
  prometheusQueryDuration: Histogram<'kind' | 'status'>
  // SPOT / aggregator telemetry (Session Y+)
  sseActive:               Gauge<'level'>
  sseTotal:                Counter<'level' | 'outcome'>
  sseRateLimit:            Counter<'level'>
  collectorRun:            Histogram<'collector' | 'status'>
  collectorLastSuccess:    Gauge<'collector'>
  collectorFailures:       Gauge<'collector'>
  collectorSkipped:        Counter<'collector'>
  hardwareItems:           Gauge<'kind' | 'device' | 'item'>
}

function createMetrics(): MetricsBundle {
  const registry = new Registry()
  registry.setDefaultLabels({ app: 'cc-app' })
  collectDefaultMetrics({ register: registry, prefix: 'cmd_' })

  const httpDuration = new Histogram({
    name: 'cmd_http_request_duration_seconds',
    help: 'HTTP request duration in seconds, observed at route handler boundary',
    labelNames: ['method', 'route', 'status'],
    buckets: [0.01, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
    registers: [registry],
  })
  const httpTotal = new Counter({
    name: 'cmd_http_requests_total',
    help: 'HTTP requests total, labelled by route + status',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  })
  const proxmoxDuration = new Histogram({
    name: 'cmd_proxmox_request_duration_seconds',
    help: 'Duration of outbound Proxmox VE API requests',
    labelNames: ['endpoint', 'status'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [registry],
  })
  const prometheusQueryDuration = new Histogram({
    name: 'cmd_prometheus_query_duration_seconds',
    help: 'Duration of outbound Prometheus queries (instant + range)',
    labelNames: ['kind', 'status'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10],
    registers: [registry],
  })

  // ---- SSE (aggStore) metrics ----
  const sseActive = new Gauge({
    name: 'cmd_agg_sse_active_connections',
    help: 'Active SSE clients on /api/agg/stream (grouped by level)',
    labelNames: ['level'],
    registers: [registry],
  })
  const sseTotal = new Counter({
    name: 'cmd_agg_sse_connections_total',
    help: 'Total SSE connections opened; outcome=opened|rejected|closed',
    labelNames: ['level', 'outcome'],
    registers: [registry],
  })
  const sseRateLimit = new Counter({
    name: 'cmd_agg_sse_rate_limit_hits_total',
    help: 'SSE connection attempts rejected due to per-user limit',
    labelNames: ['level'],
    registers: [registry],
  })
  // Collectors inside cc-app. status=ok|error.
  const collectorRun = new Histogram({
    name: 'cmd_collector_run_seconds',
    help: 'Duration of in-process collector runs , status=ok|error',
    labelNames: ['collector', 'status'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [registry],
  })

  // Is a collector alive: alert on time() - last_success > 3 × its interval, or failures > 0 for long.
  const collectorLastSuccess = new Gauge({
    name: 'cmd_collector_last_success_timestamp_seconds',
    help: 'Unix time of the last successful run of an in-process collector',
    labelNames: ['collector'],
    registers: [registry],
  })
  const collectorFailures = new Gauge({
    name: 'cmd_collector_consecutive_failures',
    help: 'Failed runs in a row of an in-process collector (0 after a success)',
    labelNames: ['collector'],
    registers: [registry],
  })
  const collectorSkipped = new Counter({
    name: 'cmd_collector_skipped_total',
    help: 'Runs skipped because the previous run of the collector was still in progress',
    labelNames: ['collector'],
    registers: [registry],
  })

  // What the normal.hardware collector found for every rack device — shows when a rack entry did not match the metrics.
  const hardwareItems = new Gauge({
    name: 'cmd_hardware_items',
    help: 'Items found per rack device by the hardware collector (bays, disks, ports, nics, fans, psus, sas_ports)',
    labelNames: ['kind', 'device', 'item'],
    registers: [registry],
  })

  return {
    registry, httpDuration, httpTotal,
    proxmoxDuration, prometheusQueryDuration,
    sseActive, sseTotal, sseRateLimit, collectorRun, collectorLastSuccess, collectorFailures, collectorSkipped, hardwareItems,
  }
}

const g = globalThis as unknown as { [GLOBAL_KEY]?: MetricsBundle }
export const metrics: MetricsBundle = g[GLOBAL_KEY] ?? (g[GLOBAL_KEY] = createMetrics())

// ---- HTTP route wrapper ----------------------------------------------------

type Handler<C> = (req: NextRequest, ctx: C) => Promise<Response> | Response

export function withMetrics<C>(route: string, handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    const start = process.hrtime.bigint()
    const method = req.method
    let status = 500
    try {
      const res = await handler(req, ctx)
      status = res.status
      return res
    } catch (e) {
      status = 500
      throw e
    } finally {
      const sec = Number(process.hrtime.bigint() - start) / 1e9
      const labels = { method, route, status: String(status) }
      metrics.httpDuration.observe(labels, sec)
      metrics.httpTotal.inc(labels)
    }
  }
}

// ---- Axios helper — called from the interceptor ------------------------------

export function observeProxmox(endpoint: string, status: number, seconds: number): void {
  metrics.proxmoxDuration.observe({ endpoint, status: String(status) }, seconds)
}

export function observePrometheusQuery(kind: 'instant' | 'range', status: number, seconds: number): void {
  metrics.prometheusQueryDuration.observe({ kind, status: String(status) }, seconds)
}

// ---- SPOT / SSE observers ---------------------------------------------------

/** Called when an SSE client connects (200 outcome) or gets 429/500 (rejected). */
export function observeSseOpen(level: string, outcome: 'opened' | 'rejected'): void {
  metrics.sseTotal.inc({ level, outcome })
  if (outcome === 'opened') metrics.sseActive.inc({ level })
}

export function observeSseClose(level: string): void {
  metrics.sseTotal.inc({ level, outcome: 'closed' })
  metrics.sseActive.dec({ level })
}

export function observeSseRateLimit(level: string): void {
  metrics.sseRateLimit.inc({ level })
}

export function observeCollector(collector: string, status: 'ok' | 'error', seconds: number, consecutiveFailures: number): void {
  metrics.collectorRun.observe({ collector, status }, seconds)
  metrics.collectorFailures.set({ collector }, consecutiveFailures)
  if (status === 'ok') metrics.collectorLastSuccess.set({ collector }, Date.now() / 1000)
}

export function observeCollectorSkipped(collector: string): void {
  metrics.collectorSkipped.inc({ collector })
}

// ---- Render helper ---------------------------------------------------------

export async function renderMetrics(): Promise<NextResponse> {
  const body = await metrics.registry.metrics()
  return new NextResponse(body, {
    status: 200,
    headers: { 'content-type': metrics.registry.contentType },
  })
}
