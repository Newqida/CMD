import axios from 'axios'
import { loadInventory, prometheusAuth } from './inventory'

// Alertmanager v2 API. Живёт на Prometheus (<ip>).
//
// Приоритет URL:
//   1. env ALERTMANAGER_URL (dev/CI override)
//   2. inventory.json alertmanager.url (portable)
//   3. default в inventory.ts

let _amClient: ReturnType<typeof axios.create> | null = null
function getAmClient() {
  if (_amClient) return _amClient
  _amClient = axios.create({
    baseURL: process.env.ALERTMANAGER_URL ?? loadInventory().alertmanager.url,
    timeout: 10000,
  })
  return _amClient
}

// AM v2 alert объект — то что вернёт /api/v2/alerts.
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
  try {
    const res = await getAmClient().get('/api/v2/alerts', {
      params: {
        active: true,
        silenced: true,
        inhibited: true,
        unprocessed: false,
      },
    })
    return (res.data ?? []) as AmAlert[]
  } catch {
    return []
  }
}

// Prometheus rules snapshot — вместе с текущим state (inactive / pending / firing)
// используется как источник истины «какие правила настроены». Alertmanager
// возвращает только уже сработавшие, а нам полезно видеть весь набор.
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
  try {
    const prometheusUrl = process.env.PROMETHEUS_URL ?? loadInventory().prometheus.url
    const res = await axios.get(`${prometheusUrl}/api/v1/rules`, { timeout: 10000, auth: prometheusAuth() })
    return (res.data?.data?.groups ?? []) as PromRuleGroup[]
  } catch {
    return []
  }
}

// --- Silences (AM v2) --------------------------------------------------------
// Silence = временное подавление alerts по label matchers. Живут до `endsAt`,
// потом Alertmanager сам их expires. Тип уходит в UI как "expired".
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
  try {
    const res = await getAmClient().get('/api/v2/silences')
    return (res.data ?? []) as AmSilence[]
  } catch {
    return []
  }
}

// Создать silence. Возвращает { silenceID } или бросает.
// matchers обычно берут `alertname` + `instance` из активного алерта.
export async function createSilence(input: {
  matchers:  AmSilence['matchers']
  startsAt:  string   // ISO
  endsAt:    string   // ISO
  createdBy: string
  comment:   string
}): Promise<{ silenceID: string }> {
  const res = await getAmClient().post('/api/v2/silences', input)
  return res.data as { silenceID: string }
}

export async function deleteSilence(id: string): Promise<void> {
  await getAmClient().delete(`/api/v2/silence/${id}`)
}
