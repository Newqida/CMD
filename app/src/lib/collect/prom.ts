// Prometheus + Loki clients for the collectors.
// URL: env PROMETHEUS_URL / LOKI_URL, otherwise inventory (prometheus.url / loki.url).

import axios, { type AxiosInstance } from 'axios'
import { loadInventory, prometheusAuth } from '@/lib/inventory'
import { observePrometheusQuery } from '@/lib/metrics'

export interface PromInstantResult {
  metric: Record<string, string>
  value: [number, string]
}

export interface PromRangeResult {
  metric: Record<string, string>
  values: Array<[number, string]>
}

// The address comes from the site settings, which the Site editor can change at runtime: the client is
// rebuilt when the address or login changes, so an edit applies without a restart.
let promHttp: { key: string; http: AxiosInstance } | null = null
function prom(): AxiosInstance {
  const baseURL = process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url
  const auth = prometheusAuth()
  const key = `${baseURL}|${auth?.username ?? ''}|${auth?.password ?? ''}`
  if (promHttp?.key !== key) promHttp = { key, http: axios.create({ baseURL, timeout: 8000, auth }) }
  return promHttp.http
}

/** timeoutSec — Prometheus stops evaluating after that (its own `timeout` parameter), for user-written queries */
export async function query(promql: string, timeoutSec?: number): Promise<PromInstantResult[]> {
  const start = process.hrtime.bigint()
  let status = 0
  try {
    const res = await prom().get('/api/v1/query', { params: { query: promql, ...(timeoutSec ? { timeout: `${timeoutSec}s` } : {}) } })
    status = res.status
    if (res.data?.status !== 'success') {
      throw new Error(`prometheus query failed: ${res.data?.error ?? 'unknown'}`)
    }
    return (res.data.data.result ?? []) as PromInstantResult[]
  } finally {
    observePrometheusQuery('instant', status, Number(process.hrtime.bigint() - start) / 1e9)
  }
}

export async function queryRange(promql: string, start: number, end: number, step: number): Promise<PromRangeResult[]> {
  const t0 = process.hrtime.bigint()
  let status = 0
  try {
    const res = await prom().get('/api/v1/query_range', { params: { query: promql, start, end, step } })
    status = res.status
    if (res.data?.status !== 'success') {
      throw new Error(`prometheus query_range failed: ${res.data?.error ?? 'unknown'}`)
    }
    return (res.data.data.result ?? []) as PromRangeResult[]
  } finally {
    observePrometheusQuery('range', status, Number(process.hrtime.bigint() - t0) / 1e9)
  }
}

// The first value of an instant query or 0 (empty result / NaN).
export async function scalar(promql: string): Promise<number> {
  const rows = await query(promql)
  const v = Number(rows[0]?.value[1])
  return Number.isFinite(v) ? v : 0
}

// ---- Loki — gateway logs (gw_nginx / gw_firewall / gw_fail2ban) ----

let lokiHttp: { key: string; http: AxiosInstance } | null = null
function loki(): AxiosInstance {
  const baseURL = process.env.LOKI_URL || loadInventory().loki.url
  if (lokiHttp?.key !== baseURL) lokiHttp = { key: baseURL, http: axios.create({ baseURL, timeout: 15000 }) }
  return lokiHttp.http
}

export async function lokiQuery(logql: string): Promise<PromInstantResult[]> {
  const res = await loki().get('/loki/api/v1/query', { params: { query: logql } })
  if (res.data?.status !== 'success') {
    throw new Error(`loki query failed: ${res.data?.error ?? 'unknown'}`)
  }
  return (res.data.data.result ?? []) as PromInstantResult[]
}

export interface LokiLogLine {
  ts: number                        // unix ms
  line: string
  labels: Record<string, string>    // stream labels + structured metadata (ip, country, org…)
}

// The latest log lines (log query, newest first). sinceSec — search depth.
export async function lokiLogs(logql: string, limit = 20, sinceSec = 7 * 86400): Promise<LokiLogLine[]> {
  const end = Date.now() * 1e6
  const start = end - sinceSec * 1e9
  const res = await loki().get('/loki/api/v1/query_range', {
    params: { query: logql, limit, direction: 'backward', start: String(start), end: String(end) },
  })
  if (res.data?.status !== 'success') {
    throw new Error(`loki query_range failed: ${res.data?.error ?? 'unknown'}`)
  }
  const out: LokiLogLine[] = []
  for (const s of (res.data.data.result ?? []) as { stream: Record<string, string>; values: [string, string][] }[]) {
    for (const [ns, line] of s.values) out.push({ ts: Math.floor(Number(ns) / 1e6), line, labels: s.stream })
  }
  return out.sort((a, b) => b.ts - a.ts).slice(0, limit)
}
