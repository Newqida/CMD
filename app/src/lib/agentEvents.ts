// Events from an agent: the moment something changed on a server, not the state afterwards.
//
// A snapshot answers "what is this server now". That is a different question from "when did the disk go",
// and the second one is the one somebody asks at three in the morning. The agent notices the change — it
// compares the snapshot it is about to send with the last one it sent — and the hub only stores, trims and
// shows what arrived.
//
// Not alerts. Nothing here fires, pages anybody or waits to be acknowledged: it is the history of what the
// iron did. Alert rules live in their own place and work off metrics.
import { prisma } from './prisma'

/** Kinds CMD knows how to word. One it does not is still stored and shown by its own name. */
export const EVENT_KINDS = [
  'disk-gone', 'disk-new', 'disk-health',
  'link-down', 'link-up', 'nic-gone', 'nic-new',
  'chassis-changed',
] as const
export type EventKind = (typeof EVENT_KINDS)[number]

export const SEVERITIES = ['info', 'warn', 'bad'] as const
export type Severity = (typeof SEVERITIES)[number]

/** One batch may not drown the hub, and one server may not fill the disk with its own history. */
export const MAX_BATCH = 200
export const KEEP_PER_AGENT = 300
const MAX_KIND = 48
const MAX_SUBJECT = 120
const MAX_DETAIL_CHARS = 2048
/** A clock that is wrong is normal; a clock that is wrong by a week is not something to store as fact. */
const FUTURE_SLACK_MS = 60 * 60_000
const PAST_LIMIT_MS = 30 * 24 * 3600_000

export interface AgentEventInput {
  at: Date
  kind: string
  severity: Severity
  subject: string
  detail: Record<string, string> | null
}

export interface AgentEventRow {
  id: string
  at: string
  receivedAt: string
  kind: string
  severity: Severity
  subject: string
  detail: Record<string, string> | null
}

/**
 * Takes the events of one batch out of whatever arrived. Anything that cannot be read is dropped rather
 * than guessed at, and the caller is told how many were dropped — a silent loss of half a batch is how an
 * agent and a hub get out of step without anybody noticing.
 */
export function normalizeEvents(body: unknown): { events: AgentEventInput[]; dropped: number } {
  const raw = (body as { events?: unknown })?.events
  if (!Array.isArray(raw)) return { events: [], dropped: 0 }
  const events: AgentEventInput[] = []
  let dropped = 0
  for (const item of raw.slice(0, MAX_BATCH)) {
    const one = normalizeOne(item)
    if (one) events.push(one)
    else dropped++
  }
  return { events, dropped: dropped + Math.max(0, raw.length - MAX_BATCH) }
}

function normalizeOne(item: unknown): AgentEventInput | null {
  if (typeof item !== 'object' || item === null) return null
  const o = item as Record<string, unknown>
  const kind = text(o.kind, MAX_KIND)
  const subject = text(o.subject, MAX_SUBJECT)
  if (!kind || !subject) return null
  const at = moment(o.at)
  if (!at) return null
  const severity = SEVERITIES.includes(o.severity as Severity) ? (o.severity as Severity) : 'info'
  return { at, kind, severity, subject, detail: detailOf(o.detail) }
}

const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim().length > 0 ? v.trim().slice(0, max) : null

/** The agent's own clock, kept only when it is believable; receivedAt is the hub's own record either way. */
function moment(v: unknown): Date | null {
  if (typeof v !== 'string') return null
  const ms = Date.parse(v)
  if (!Number.isFinite(ms)) return null
  const now = Date.now()
  if (ms > now + FUTURE_SLACK_MS || ms < now - PAST_LIMIT_MS) return null
  return new Date(ms)
}

/** Flat strings only: the particulars are for a person to read, not a structure for code to walk. */
function detailOf(v: unknown): Record<string, string> | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const out: Record<string, string> = {}
  for (const [k, value] of Object.entries(v as Record<string, unknown>)) {
    if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') continue
    const key = k.slice(0, 32)
    out[key] = String(value).slice(0, 200)
  }
  if (Object.keys(out).length === 0) return null
  return JSON.stringify(out).length > MAX_DETAIL_CHARS ? null : out
}

/** Writes a batch and trims the server's history to the last few hundred. Returns how many were written. */
export async function recordEvents(agentId: string, events: AgentEventInput[]): Promise<number> {
  if (events.length === 0) return 0
  const written = await prisma.agentEvent.createMany({
    data: events.map((e) => ({
      agentId,
      at: e.at,
      kind: e.kind,
      severity: e.severity,
      subject: e.subject,
      detail: e.detail ?? undefined,
    })),
  })
  await trim(agentId)
  return written.count
}

/** The oldest go when a server has more history than anybody will read. */
async function trim(agentId: string): Promise<void> {
  const keep = await prisma.agentEvent.findMany({
    where: { agentId },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    select: { id: true },
    take: KEEP_PER_AGENT,
  })
  if (keep.length < KEEP_PER_AGENT) return
  await prisma.agentEvent.deleteMany({
    where: { agentId, id: { notIn: keep.map((k) => k.id) } },
  })
}

/** One server's history, newest first. */
export async function listEvents(agentId: string, limit = 50): Promise<AgentEventRow[]> {
  const rows = await prisma.agentEvent.findMany({
    where: { agentId },
    orderBy: [{ at: 'desc' }, { id: 'desc' }],
    take: Math.min(Math.max(limit, 1), KEEP_PER_AGENT),
  })
  return rows.map((r) => ({
    id: String(r.id),
    at: r.at.toISOString(),
    receivedAt: r.receivedAt.toISOString(),
    kind: r.kind,
    severity: (SEVERITIES.includes(r.severity as Severity) ? r.severity : 'info') as Severity,
    subject: r.subject,
    detail: (r.detail as Record<string, string> | null) ?? null,
  }))
}
