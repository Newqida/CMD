// Prometheus exporter для cc-app.
//
// Экспозит:
//   - Node.js process metrics (CPU, RAM, GC, event loop lag) — collectDefaultMetrics
//   - cmd_http_request_duration_seconds{method,route,status} — Histogram
//   - cmd_http_requests_total{method,route,status}           — Counter
//   - cmd_proxmox_request_duration_seconds{endpoint,status}  — Histogram (axios interceptor)
//   - cmd_prometheus_query_duration_seconds{kind,status}     — Histogram (axios interceptor)
//
// Singleton Registry через `globalThis` guard — иначе hot-reload / duplicate imports
// в Next.js dev mode дублируют регистрацию и prom-client бросает.
//
// Использование в route handlers: `export const GET = withMetrics('/api/foo', handler)`.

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

  // ---- SPOT (aggStore SSE) метрики ----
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
  // Коллекторы внутри cc-app (бывший aggregator aggregator). status=ok|error.
  const collectorRun = new Histogram({
    name: 'cmd_collector_run_seconds',
    help: 'Duration of in-process collector runs , status=ok|error',
    labelNames: ['collector', 'status'],
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [registry],
  })

  // Что коллектор normal.hardware нашёл по каждому устройству из rack — видно, если запись rack не сошлась с метриками.
  const hardwareItems = new Gauge({
    name: 'cmd_hardware_items',
    help: 'Items found per rack device by the hardware collector (bays, disks, ports, nics, fans, psus, sas_ports)',
    labelNames: ['kind', 'device', 'item'],
    registers: [registry],
  })

  return {
    registry, httpDuration, httpTotal,
    proxmoxDuration, prometheusQueryDuration,
    sseActive, sseTotal, sseRateLimit, collectorRun, hardwareItems,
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

// ---- Axios helper — вызывается из interceptor ------------------------------

export function observeProxmox(endpoint: string, status: number, seconds: number): void {
  metrics.proxmoxDuration.observe({ endpoint, status: String(status) }, seconds)
}

export function observePrometheusQuery(kind: 'instant' | 'range', status: number, seconds: number): void {
  metrics.prometheusQueryDuration.observe({ kind, status: String(status) }, seconds)
}

// ---- SPOT / SSE observers ---------------------------------------------------

/** Вызывается когда SSE-клиент подключается (200 outcome) или получает 429/500 (rejected). */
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

export function observeCollector(collector: string, status: 'ok' | 'error', seconds: number): void {
  metrics.collectorRun.observe({ collector, status }, seconds)
}

// ---- Render helper ---------------------------------------------------------

export async function renderMetrics(): Promise<NextResponse> {
  const body = await metrics.registry.metrics()
  return new NextResponse(body, {
    status: 200,
    headers: { 'content-type': metrics.registry.contentType },
  })
}
