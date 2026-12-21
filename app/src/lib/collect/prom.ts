// Prometheus + Loki clients for the collectors.
// URL: the site's connection (Settings → Sites) when one is stored, otherwise env PROMETHEUS_URL /
// LOKI_URL, otherwise site.json (prometheus.url / loki.url).

import axios, { type AxiosInstance } from 'axios'
import { loadInventory, prometheusAuth } from '@/lib/inventory'
import { endpoint } from './endpoints'
import { observePrometheusQuery } from '@/lib/metrics'

export interface PromInstantResult {
  metric: Record<string, string>
  value: [number, string]
}

export interface PromRangeResult {
  metric: Record<string, string>
  values: Array<[number, string]>
}

export type BasicAuth = { username: string; password: string }

/**
 * Which login to knock with. A stored connection says WHERE a service is; it says WHO only when somebody
 * actually typed a login into it. An empty login is not a decision to knock anonymously — it is a field
 * nobody filled, so the credentials from `.env` still stand behind it.
 *
 * Getting this backwards is not a small bug: a stored connection with no login cancelled working
 * credentials, every collector got HTTP 401 from a Prometheus that was up and merely wanted a password,
 * and the whole site went blank with "the collector did not answer" (10 December, on the live install).
 */
export function pickAuth(stored: BasicAuth | undefined, fromEnv: BasicAuth | undefined): BasicAuth | undefined {
  if (stored && stored.username && stored.password) return stored
  return fromEnv
}

// The address comes from the site settings, which the Site editor can change at runtime: the client is
// rebuilt when the address or login changes, so an edit applies without a restart.
let promHttp: { key: string; http: AxiosInstance } | null = null
function prom(): AxiosInstance {
  // a connection stored for this site wins over .env: changing it in Settings applies without a restart
  const stored = endpoint('prometheus')
  const baseURL = stored?.url ?? process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url
  const auth = pickAuth(stored?.auth, prometheusAuth())
  const token = stored?.token
  const key = `${baseURL}|${auth?.username ?? ''}|${auth?.password ?? ''}|${token ? 'bearer' : ''}`
  if (promHttp?.key !== key) {
    promHttp = {
      key,
      http: axios.create({
        baseURL, timeout: 8000, auth,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }),
    }
  }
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
  const stored = endpoint('loki')
  const baseURL = stored?.url || process.env.LOKI_URL || loadInventory().loki.url
  const token = stored?.token
  const auth = pickAuth(stored?.auth, prometheusAuth())
  const key = `${baseURL}|${auth?.username ?? ''}|${auth?.password ?? ''}|${token ? 'bearer' : ''}`
  if (lokiHttp?.key !== key) {
    lokiHttp = {
      key,
      http: axios.create({
        baseURL, timeout: 15000,
        auth,                                    // same rule as Prometheus: an empty login hides nothing
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      }),
    }
  }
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

let soleCache: { at: number; value: string } | null = null
/**
 * The one node_exporter instance the store has, when it has exactly one: what a server on the diagram with no
 * instance of its own is read as, so a single-server site needs no label typed in. '' — none or several.
 */
export async function soleNodeInstance(): Promise<string> {
  if (soleCache && Date.now() - soleCache.at < 5 * 60_000) return soleCache.value
  let value = ''
  try {
    const rows = await query('group by (instance) (node_uname_info)')
    const all = Array.from(new Set(rows.map((r) => r.metric.instance).filter(Boolean)))
    value = all.length === 1 ? all[0] : ''
  } catch { /* the store is unreachable: no guess */ }
  soleCache = { at: Date.now(), value }
  return value
}

/** Puts figures into the hub's own store (VictoriaMetrics takes Prometheus text). A site that reads somebody's
 *  Prometheus instead has nowhere to put them: that answers 404, and the caller carries on without history. */
export async function writeMetrics(lines: string): Promise<void> {
  if (!lines) return
  await prom().post('/api/v1/import/prometheus', lines, { headers: { 'Content-Type': 'text/plain' } })
}
