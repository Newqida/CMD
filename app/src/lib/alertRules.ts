// CMD's own alert rules: created on the Events → Alerts page, stored in the settings table (key alertRules)
// and evaluated by the cmd-alerts collector inside cc-app. Prometheus is only queried — its rule files
// and config stay untouched, so this works on any site that has Prometheus at all.
//
// A rule: PromQL → every returned series is compared with the threshold. A series that matches
// the condition is "pending"; after `forSec` seconds without a break it becomes "firing".

import { TOPICS, type Topic } from '@/lib/alertTopics'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { query } from '@/lib/collect/prom'
import { notify, CHANNELS, type Channel } from '@/lib/notify'

const OPS = ['>', '>=', '<', '<=', '==', '!='] as const
export type Op = (typeof OPS)[number]
const SEVERITIES = ['warning', 'critical'] as const
export type Severity = (typeof SEVERITIES)[number]

export interface AlertRule {
  id: string
  name: string
  query: string
  op: Op
  threshold: number
  forSec: number
  severity: Severity
  summary?: string
  enabled: boolean
  /** where to send a message when the rule starts and stops firing (empty — only shown in Events) */
  notify?: Channel[]
  /** the group it is shown in on Events; without it the topic is guessed from the query (topicOf) */
  topic?: Topic
  /** the inventory device the rule was made for (its page lists it) */
  deviceId?: number
}


export type RuleState = 'inactive' | 'pending' | 'firing' | 'error' | 'disabled'
export interface RuleMatch { labels: Record<string, string>; value: number; since: number; state: 'pending' | 'firing' }
export interface RuleStatus {
  id: string
  name: string
  severity: Severity
  summary: string
  state: RuleState
  error: string | null
  matches: RuleMatch[]
}
export interface CmdAlertsSnapshot { rules: RuleStatus[]; firing: number; pending: number; total: number }

const KEY = 'alertRules'
const MAX_RULES = 50

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)
const str = (x: unknown) => (typeof x === 'string' ? x.trim() : '')
const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' && x.trim() !== '' ? Number(x) : NaN)
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'rule'

export function validateRules(value: unknown): { value: AlertRule[] } | { error: string } {
  if (!Array.isArray(value)) return { error: 'list expected' }
  if (value.length > MAX_RULES) return { error: `at most ${MAX_RULES} rules` }
  const out: AlertRule[] = []
  const ids = new Set<string>()
  for (const [i, raw] of Array.from(value.entries())) {
    if (!isObj(raw)) return { error: `rule ${i + 1}: object expected` }
    const name = str(raw.name).slice(0, 80)
    const q = str(raw.query)
    if (!name) return { error: `rule ${i + 1}: name is required` }
    if (!q || q.length > 500) return { error: `${name}: query is required (up to 500 characters)` }
    const op = str(raw.op) as Op
    if (!OPS.includes(op)) return { error: `${name}: unknown comparison "${raw.op}"` }
    const threshold = num(raw.threshold)
    if (!Number.isFinite(threshold)) return { error: `${name}: threshold must be a number` }
    const forSec = raw.forSec === undefined || raw.forSec === '' ? 0 : num(raw.forSec)
    if (!Number.isInteger(forSec) || forSec < 0 || forSec > 86400) return { error: `${name}: duration must be 0..86400 seconds` }
    const severity = (str(raw.severity) || 'warning') as Severity
    if (!SEVERITIES.includes(severity)) return { error: `${name}: severity is warning or critical` }
    let id = str(raw.id) ? slug(str(raw.id)) : slug(name)
    for (let n = 2; ids.has(id); n++) id = `${slug(name)}-${n}`
    ids.add(id)
    const rule: AlertRule = { id, name, query: q, op, threshold, forSec, severity, enabled: raw.enabled !== false }
    const summary = str(raw.summary).slice(0, 200)
    if (summary) rule.summary = summary
    const channels = Array.isArray(raw.notify) ? raw.notify.filter((c): c is Channel => (CHANNELS as readonly unknown[]).includes(c)) : []
    if (channels.length) rule.notify = Array.from(new Set(channels))
    if ((TOPICS as readonly unknown[]).includes(raw.topic)) rule.topic = raw.topic as Topic
    if (Number.isInteger(raw.deviceId) && (raw.deviceId as number) > 0) rule.deviceId = raw.deviceId as number
    out.push(rule)
  }
  return { value: out }
}

export async function loadRules(): Promise<AlertRule[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
  if (!row) return []
  try {
    const res = validateRules(JSON.parse(row.value))
    return 'value' in res ? res.value : []
  } catch { return [] }
}

export async function saveRules(rules: AlertRule[], user: string): Promise<void> {
  const value = JSON.stringify(rules)
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value, updatedBy: user }, create: { key: KEY, value, updatedBy: user } })
  logger.info({ audit: 'alert-rules', user, count: rules.length }, 'alert rules saved')
}

function compare(v: number, op: Op, t: number): boolean {
  switch (op) {
    case '>': return v > t
    case '>=': return v >= t
    case '<': return v < t
    case '<=': return v <= t
    case '==': return v === t
    case '!=': return v !== t
  }
}

// Instant query → a list of series. A scalar result (e.g. `1 + 1`) becomes one series without labels.
export async function seriesOf(promql: string, timeoutSec?: number): Promise<{ metric: Record<string, string>; value: [number, string] }[]> {
  const rows = (await query(promql, timeoutSec)) as unknown
  if (Array.isArray(rows) && rows.length === 2 && typeof rows[0] === 'number') return [{ metric: {}, value: rows as [number, string] }]
  return rows as { metric: Record<string, string>; value: [number, string] }[]
}

// The text Prometheus returned (bad PromQL → 400 with an "error" field), otherwise the plain message.
export function promError(e: unknown): string {
  const data = (e as { response?: { data?: { error?: string } } })?.response?.data
  return (data?.error ?? (e instanceof Error ? e.message : String(e))).slice(0, 200)
}

// rule id + label set → since when the condition holds (process memory; a restart starts the timers over)
const G = globalThis as unknown as { __cmdAlertSince?: Map<string, number>; __cmdAlertFiring?: Set<string> }
const since = (G.__cmdAlertSince ??= new Map())
// rules firing at the previous evaluation — a change either way sends a message to the rule's channels
const wasFiring = (G.__cmdAlertFiring ??= new Set())

function announce(rule: AlertRule, status: RuleStatus): void {
  if (!rule.notify?.length || status.state === 'error') return
  const firing = status.state === 'firing'
  if (firing === wasFiring.has(rule.id)) return
  if (firing) wasFiring.add(rule.id); else wasFiring.delete(rule.id)
  const worst = status.matches.find(m => m.state === 'firing')
  const text = firing
    ? `🔥 ${rule.severity.toUpperCase()} · ${rule.name}${rule.summary ? `\n${rule.summary}` : ''}${worst ? `\n= ${Number(worst.value.toFixed(2))}` : ''}`
    : `✅ ${rule.name} — OK`
  void notify(rule.notify, text)
}

const labelKey = (l: Record<string, string>) => JSON.stringify(Object.keys(l).sort().map((k) => [k, l[k]]))

export async function evaluateRules(): Promise<CmdAlertsSnapshot> {
  const rules = await loadRules()
  const now = Date.now() / 1000
  const seen = new Set<string>()
  const statuses = await Promise.all(rules.map(async (r): Promise<RuleStatus> => {
    const base = { id: r.id, name: r.name, severity: r.severity, summary: r.summary ?? '' }
    if (!r.enabled) return { ...base, state: 'disabled', error: null, matches: [] }
    try {
      const matches: RuleMatch[] = []
      for (const row of await seriesOf(r.query)) {
        const value = Number(row.value[1])
        if (!Number.isFinite(value) || !compare(value, r.op, r.threshold)) continue
        const labels = Object.fromEntries(Object.entries(row.metric).filter(([k]) => k !== '__name__'))
        const key = `${r.id}|${labelKey(labels)}`
        seen.add(key)
        if (!since.has(key)) since.set(key, now)
        const from = since.get(key)!
        matches.push({ labels, value, since: from, state: now - from >= r.forSec ? 'firing' : 'pending' })
      }
      const state: RuleState = matches.some((m) => m.state === 'firing') ? 'firing' : matches.length ? 'pending' : 'inactive'
      return { ...base, state, error: null, matches }
    } catch (e) {
      // keep the timers of a rule whose query failed once — do not reset "for" because of a network blip
      for (const k of Array.from(since.keys())) if (k.startsWith(`${r.id}|`)) seen.add(k)
      return { ...base, state: 'error', error: promError(e), matches: [] }
    }
  }))
  for (const k of Array.from(since.keys())) if (!seen.has(k)) since.delete(k)
  rules.forEach((r, i) => announce(r, statuses[i]))
  return {
    rules: statuses,
    firing: statuses.filter((s) => s.state === 'firing').length,
    pending: statuses.filter((s) => s.state === 'pending').length,
    total: rules.filter((r) => r.enabled).length,
  }
}
