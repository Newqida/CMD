import axios from 'axios'
import { loadInventory, prometheusAuth } from './inventory'
import { endpoint } from './collect/endpoints'

// Alertmanager v2 API (and Prometheus rules) — the one client: the normal.alertsFull collector reads through it,
// the silence routes write through it.
// URL: env ALERTMANAGER_URL / PROMETHEUS_URL, otherwise the site settings — read on every call, so a Site editor
// change applies without a restart.
// No catch in the readers: an unreachable Alertmanager must not look like "no alerts" — the collector marks
// the entry stale and keeps the last known alerts.

// the site's connection first (Settings → Sites), then .env, then site.json
const alertmanagerUrl = () => endpoint('alertmanager')?.url ?? process.env.ALERTMANAGER_URL ?? loadInventory().alertmanager.url
const prometheusUrl = () => process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url
const am = () => axios.create({ baseURL: alertmanagerUrl(), timeout: 8000 })

// No address — no Alertmanager on this site. The collector is then not polled at all: a site that never
// had one is not broken, and a collector failing every 15 s would keep /api/health at "degraded" forever.
export const alertmanagerConfigured = (): boolean => Boolean(alertmanagerUrl())

// AM v2 alert object — what /api/v2/alerts returns.
export interface AmAlert {
  fingerprint: string
  startsAt: string     // ISO
  endsAt:   string     // ISO (zero if active-only)
  updatedAt: string
  status: {
    state: 'active' | 'suppressed' | 'unprocessed'
    silencedBy: string[]
    inhibitedBy: string[]
  }
  labels: Record<string, string>
  annotations: Record<string, string>
  receivers: Array<{ name: string }>
}

export async function getActiveAlerts(): Promise<AmAlert[]> {
  const res = await am().get('/api/v2/alerts', { params: { active: true, silenced: true, inhibited: true, unprocessed: false } })
  return (res.data ?? []) as AmAlert[]
}

// Prometheus rules snapshot — together with the current state (inactive / pending / firing)
// it is the source of truth for "which rules are configured". Alertmanager
// returns only the ones that fired, and we want to see the whole set.
export interface PromRule {
  name: string
  query: string
  duration: number
  labels: Record<string, string>
  annotations: Record<string, string>
  state?: 'inactive' | 'pending' | 'firing'
  health: 'ok' | 'err' | 'unknown'
  type: 'alerting' | 'recording'
  alerts?: Array<{
    labels: Record<string, string>
    annotations: Record<string, string>
    state: string
    activeAt: string
    value: string
  }>
  lastError?: string
}
export interface PromRuleGroup {
  name: string
  file: string
  interval: number
  rules: PromRule[]
}

export async function getRules(): Promise<PromRuleGroup[]> {
  const res = await axios.get(`${prometheusUrl()}/api/v1/rules`, { timeout: 8000, auth: prometheusAuth() })
  return (res.data?.data?.groups ?? []) as PromRuleGroup[]
}

// --- Silences (AM v2) --------------------------------------------------------
// Silence = temporary suppression of alerts by label matchers. They live until `endsAt`,
// then Alertmanager expires them itself. The type reaches the UI as "expired".
export interface AmSilence {
  id:        string
  status:    { state: 'active' | 'pending' | 'expired' }
  startsAt:  string
  endsAt:    string
  createdBy: string
  comment:   string
  matchers:  Array<{ name: string; value: string; isRegex: boolean; isEqual: boolean }>
}

export async function getSilences(): Promise<AmSilence[]> {
  const res = await am().get('/api/v2/silences')
  return (res.data ?? []) as AmSilence[]
}

// Create a silence. Returns { silenceID } or throws.
// matchers usually take `alertname` + `instance` from the active alert.
export async function createSilence(input: {
  matchers:  AmSilence['matchers']
  startsAt:  string   // ISO
  endsAt:    string   // ISO
  createdBy: string
  comment:   string
}): Promise<{ silenceID: string }> {
  const res = await am().post('/api/v2/silences', input)
  return res.data as { silenceID: string }
}

export async function deleteSilence(id: string): Promise<void> {
  await am().delete(`/api/v2/silence/${encodeURIComponent(id)}`)
}
