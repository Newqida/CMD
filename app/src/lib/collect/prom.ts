// Prometheus + Loki клиенты для коллекторов (порт aggregator clients/prometheus.ts).
// URL: env PROMETHEUS_URL / LOKI_URL, иначе inventory (prometheus.url) / Prometheus:3100.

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

let promHttp: AxiosInstance | null = null
function prom(): AxiosInstance {
  if (!promHttp) {
    promHttp = axios.create({
      baseURL: process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url,
      timeout: 8000,
      auth: prometheusAuth(),
    })
  }
  return promHttp
}

export async function query(promql: string): Promise<PromInstantResult[]> {
  const start = process.hrtime.bigint()
  let status = 0
  try {
    const res = await prom().get('/api/v1/query', { params: { query: promql } })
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

// Первое значение instant-запроса или 0 (пустой результат / NaN).
export async function scalar(promql: string): Promise<number> {
  const rows = await query(promql)
  const v = Number(rows[0]?.value[1])
  return Number.isFinite(v) ? v : 0
}

// ---- Loki (Prometheus:3100) — логи шлюза шлюз (gw_nginx / gw_firewall / gw_fail2ban) ----

let lokiHttp: AxiosInstance | null = null
function loki(): AxiosInstance {
  if (!lokiHttp) {
    lokiHttp = axios.create({ baseURL: process.env.LOKI_URL || loadInventory().loki.url, timeout: 15000 })
  }
  return lokiHttp
}

// Instant-запрос LogQL (метрический: sum by (...) (count_over_time(...))).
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
  labels: Record<string, string>    // метки потока + structured metadata (ip, country, org…)
}

// Последние строки лога (log query, новые первыми). sinceSec — глубина поиска.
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
