// Cloudflare API v4 wrapper — a minimal client for the DNS records of one zone.
//
// Env vars:
//   CLOUDFLARE_API_TOKEN  — API Token (scope: Zone:DNS:Edit, Zone:Zone:Read)
//   CLOUDFLARE_ZONE_ID    — Zone ID (dashboard.cloudflare.com → Zone → Overview)
//
// Without a token every method returns {ok:false, error:'not_configured'} — the UI shows
// setup instructions instead of an error.

import axios, { AxiosInstance } from 'axios'

export interface CfDnsRecord {
  id:       string
  type:     string      // A, AAAA, CNAME, TXT, MX, ...
  name:     string      // fqdn
  content:  string
  ttl:      number
  proxied:  boolean
  comment?: string | null
  tags?:    string[]
}

export interface CfZone {
  id:       string
  name:     string
  status:   string
  paused:   boolean
  plan?:    { name: string }
}

let _client: AxiosInstance | null = null
function client(): AxiosInstance | null {
  const token = process.env.CLOUDFLARE_API_TOKEN
  if (!token) return null
  if (_client) return _client
  _client = axios.create({
    baseURL: 'https://api.cloudflare.com/client/v4',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    timeout: 10_000,
  })
  return _client
}

export function isConfigured(): boolean {
  return !!(process.env.CLOUDFLARE_API_TOKEN && process.env.CLOUDFLARE_ZONE_ID)
}

export async function getZone(): Promise<CfZone | null> {
  const c = client()
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!c || !zoneId) return null
  try {
    const res = await c.get(`/zones/${zoneId}`)
    return res.data?.result ?? null
  } catch {
    return null
  }
}

export async function listDnsRecords(): Promise<CfDnsRecord[]> {
  const c = client()
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!c || !zoneId) return []
  try {
    // Cloudflare paginates by 100, more than enough for one zone.
    const res = await c.get(`/zones/${zoneId}/dns_records`, {
      params: { per_page: 100 },
    })
    return (res.data?.result ?? []) as CfDnsRecord[]
  } catch {
    return []
  }
}

export interface CreateDnsInput {
  type:    'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX'
  name:    string
  content: string
  ttl?:    number
  proxied?: boolean
  comment?: string
}

export async function createDnsRecord(input: CreateDnsInput): Promise<
  { ok: true; record: CfDnsRecord } | { ok: false; error: string }
> {
  const c = client()
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!c || !zoneId) return { ok: false, error: 'not_configured' }
  try {
    const res = await c.post(`/zones/${zoneId}/dns_records`, {
      type:    input.type,
      name:    input.name,
      content: input.content,
      ttl:     input.ttl ?? 1,  // 1 = auto
      proxied: input.proxied ?? false,
      comment: input.comment,
    })
    return { ok: true, record: res.data?.result as CfDnsRecord }
  } catch (e) {
    const err = e as { response?: { data?: { errors?: Array<{ message: string }> } }; message?: string }
    const msg = err.response?.data?.errors?.[0]?.message ?? err.message ?? 'unknown'
    return { ok: false, error: msg }
  }
}

export interface UpdateDnsInput {
  type?:    'A' | 'AAAA' | 'CNAME' | 'TXT' | 'MX'
  name?:    string
  content?: string
  ttl?:     number
  proxied?: boolean
  comment?: string
}

export async function updateDnsRecord(id: string, input: UpdateDnsInput): Promise<
  { ok: true; record: CfDnsRecord } | { ok: false; error: string }
> {
  const c = client()
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!c || !zoneId) return { ok: false, error: 'not_configured' }
  try {
    const res = await c.patch(`/zones/${zoneId}/dns_records/${encodeURIComponent(id)}`, input)
    return { ok: true, record: res.data?.result as CfDnsRecord }
  } catch (e) {
    const err = e as { response?: { data?: { errors?: Array<{ message: string }> } }; message?: string }
    const msg = err.response?.data?.errors?.[0]?.message ?? err.message ?? 'unknown'
    return { ok: false, error: msg }
  }
}

export async function deleteDnsRecord(id: string): Promise<{ ok: boolean; error?: string }> {
  const c = client()
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!c || !zoneId) return { ok: false, error: 'not_configured' }
  try {
    await c.delete(`/zones/${zoneId}/dns_records/${encodeURIComponent(id)}`)
    return { ok: true }
  } catch (e) {
    const err = e as { response?: { data?: { errors?: Array<{ message: string }> } }; message?: string }
    return { ok: false, error: err.response?.data?.errors?.[0]?.message ?? err.message ?? 'unknown' }
  }
}

// ---------------------------------------------------------------------------
// Analytics — the GraphQL Analytics API (the legacy REST API does not work with API tokens).
// Needs the Zone:Analytics:Read scope on the API token.
// Endpoint: POST /client/v4/graphql
// Docs: https://developers.cloudflare.com/analytics/graphql-api/
// ---------------------------------------------------------------------------

async function graphql<T>(query: string, variables?: Record<string, unknown>): Promise<T | null> {
  const c = client()
  if (!c) return null
  try {
    const res = await c.post('/graphql', { query, variables })
    if (res.data?.errors) return null
    return res.data?.data as T
  } catch {
    return null
  }
}

// Day-level aggregation. Date format: "2026-07-10". Limits:
// - httpRequests1dGroups supports any range
// - httpRequestsAdaptiveGroups — max 1d range (for the country breakdown)

export interface CfDayStat {
  date:            string
  requests:        number
  cachedRequests:  number
  bytes:           number
  cachedBytes:     number
  threats:         number
  pageViews:       number
  uniques:         number
}
export interface CfAnalyticsResponse {
  days:       CfDayStat[]      // sorted by date ASC
  totals: {
    requests:        number
    cachedRequests:  number
    bytes:           number
    cachedBytes:     number
    threats:         number
    pageViews:       number
    uniques:         number
    cacheHitRatio:   number   // 0..1
  }
  since:      string           // YYYY-MM-DD
  until:      string           // YYYY-MM-DD
}

// 7-day summary + timeseries. days = 1..30 (the Free plan allows roughly 7-30d).
export async function getAnalytics(days: number = 7): Promise<CfAnalyticsResponse | null> {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!zoneId) return null

  const now = new Date()
  const sinceDate = new Date(now.getTime() - (days - 1) * 86400000)
  const sinceStr  = sinceDate.toISOString().slice(0, 10)  // YYYY-MM-DD
  const untilStr  = now.toISOString().slice(0, 10)

  const query = `
    query($zone: String!, $since: String) {
      viewer {
        zones(filter: {zoneTag: $zone}) {
          httpRequests1dGroups(filter: {date_gt: $since}, limit: 40) {
            dimensions { date }
            sum {
              requests bytes threats cachedRequests cachedBytes pageViews
            }
            uniq { uniques }
          }
        }
      }
    }
  `
  interface Row {
    dimensions: { date: string }
    sum:        { requests: number; bytes: number; threats: number; cachedRequests: number; cachedBytes: number; pageViews: number }
    uniq:       { uniques: number }
  }
  interface Resp { viewer: { zones: Array<{ httpRequests1dGroups: Row[] }> } }

  // date_gt is strict — use the previous day so the first one is included.
  const dateGt = new Date(sinceDate.getTime() - 86400000).toISOString().slice(0, 10)
  const data = await graphql<Resp>(query, { zone: zoneId, since: dateGt })
  if (!data) return null

  const rows = data.viewer.zones[0]?.httpRequests1dGroups ?? []
  const days_: CfDayStat[] = rows.map(r => ({
    date:           r.dimensions.date,
    requests:       r.sum.requests,
    cachedRequests: r.sum.cachedRequests,
    bytes:          r.sum.bytes,
    cachedBytes:    r.sum.cachedBytes,
    threats:        r.sum.threats,
    pageViews:      r.sum.pageViews,
    uniques:        r.uniq.uniques,
  })).sort((a, b) => a.date.localeCompare(b.date))

  const totals = days_.reduce(
    (t, d) => ({
      requests:       t.requests + d.requests,
      cachedRequests: t.cachedRequests + d.cachedRequests,
      bytes:          t.bytes + d.bytes,
      cachedBytes:    t.cachedBytes + d.cachedBytes,
      threats:        t.threats + d.threats,
      pageViews:      t.pageViews + d.pageViews,
      uniques:        t.uniques + d.uniques,
      cacheHitRatio:  0,
    }),
    { requests: 0, cachedRequests: 0, bytes: 0, cachedBytes: 0, threats: 0, pageViews: 0, uniques: 0, cacheHitRatio: 0 },
  )
  totals.cacheHitRatio = totals.requests > 0 ? totals.cachedRequests / totals.requests : 0

  return { days: days_, totals, since: sinceStr, until: untilStr }
}

// Hourly timeseries — like the Cloudflare Overview (24h line graphs).
// The Free plan supports httpRequests1hGroups with a range of up to ~7d.
export interface CfHourStat {
  ts:              number     // unix seconds — start of the hour
  requests:        number
  cachedRequests:  number
  bytes:           number
  cachedBytes:     number
  uniques:         number
  pageViews:       number
  threats:         number
}
export async function getHourly(hoursBack: number = 24): Promise<CfHourStat[]> {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!zoneId) return []

  const since = new Date(Date.now() - hoursBack * 3600000).toISOString()

  const query = `
    query($zone: String!, $since: Time!) {
      viewer {
        zones(filter: {zoneTag: $zone}) {
          httpRequests1hGroups(filter: {datetime_gt: $since}, limit: 200, orderBy: [datetime_ASC]) {
            dimensions { datetime }
            sum {
              requests bytes threats cachedRequests cachedBytes pageViews
            }
            uniq { uniques }
          }
        }
      }
    }
  `
  interface Row {
    dimensions: { datetime: string }
    sum:        { requests: number; bytes: number; threats: number; cachedRequests: number; cachedBytes: number; pageViews: number }
    uniq:       { uniques: number }
  }
  interface Resp { viewer: { zones: Array<{ httpRequests1hGroups: Row[] }> } }
  const data = await graphql<Resp>(query, { zone: zoneId, since })
  if (!data) return []
  const rows = data.viewer.zones[0]?.httpRequests1hGroups ?? []
  return rows.map(r => ({
    ts:              Math.floor(new Date(r.dimensions.datetime).getTime() / 1000),
    requests:        r.sum.requests,
    cachedRequests:  r.sum.cachedRequests,
    bytes:           r.sum.bytes,
    cachedBytes:     r.sum.cachedBytes,
    uniques:         r.uniq.uniques,
    pageViews:       r.sum.pageViews,
    threats:         r.sum.threats,
  }))
}

// Country breakdown (last N hours, max 23 because of the 1d limit of httpRequestsAdaptive).
// clientCountryName — ISO 3166-1 alpha-2 (e.g. "US", "PL", "DE").
export interface CfCountryStat {
  country:  string
  requests: number
}
export async function getCountries(hoursBack: number = 23): Promise<CfCountryStat[]> {
  const zoneId = process.env.CLOUDFLARE_ZONE_ID
  if (!zoneId) return []

  // datetime_gt — a hard 1d cap, we take 23h to leave a margin.
  const since = new Date(Date.now() - hoursBack * 3600000).toISOString()

  const query = `
    query($zone: String!, $since: Time!) {
      viewer {
        zones(filter: {zoneTag: $zone}) {
          httpRequestsAdaptiveGroups(limit: 200, filter: {datetime_gt: $since}) {
            count
            dimensions { clientCountryName }
          }
        }
      }
    }
  `
  interface Row { count: number; dimensions: { clientCountryName: string } }
  interface Resp { viewer: { zones: Array<{ httpRequestsAdaptiveGroups: Row[] }> } }
  const data = await graphql<Resp>(query, { zone: zoneId, since })
  if (!data) return []

  const rows = data.viewer.zones[0]?.httpRequestsAdaptiveGroups ?? []
  return rows
    .map(r => ({ country: r.dimensions.clientCountryName, requests: r.count }))
    .filter(r => r.country && r.country !== 'XX')
    .sort((a, b) => b.requests - a.requests)
}
