// Fan speed of a server, set through its management controller by the collector of its site (agent/fans.go).
//
// The hub never reaches the controller itself: it writes down what an admin asked for, the collector takes it with its
// next round — seconds — and says what came of it. Off for every server until an admin turns it on, and the machine
// the collector runs on has to allow it too. "Automatic" is asked for until the collector confirms it, also after the
// switch was turned off: fans must not stay held because a program was restarted in between.

import { prisma } from '@/lib/prisma'
import { readSource, type FanReport } from '@/lib/sourceStore'

export const FANS_MIN = 20
/** how long a collector is given before its silence means something */
const ANSWER_MS = 30_000

export interface FanControl {
  /** no-source — its iDRAC / iLO is not among the sources; waiting — asked, no answer yet; old — the collector's agent
   *  does not know how; silent — the controller or the collector does not answer now; the rest is agent/fans.go's */
  state: 'no-source' | 'off' | 'waiting' | 'old' | 'silent' | FanReport['state']
  on: boolean
  /** what is asked for, 0 — automatic */
  percent: number
  /** the controller still raises the speed by itself: the figure is the lowest it goes */
  floor: boolean
  detail: string
  /** the machine that would do it */
  collector: string
  set: number
}

const FAN_STATES = ['auto', 'manual', 'hot', 'not-allowed', 'unsupported', 'refused', 'error'] as const
export function normalizeFans(v: unknown): FanReport | undefined {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const state = FAN_STATES.find((s) => s === o.state)
  if (!state) return undefined
  const p = Number(o.percent)
  return { state, percent: Number.isInteger(p) && p > 0 && p <= 100 ? p : 0, floor: o.floor === true, detail: typeof o.detail === 'string' ? o.detail.slice(0, 200) : '' }
}

interface Row { status: string; fansOn: boolean; fansPercent: number; fansSetAt: Date | null }

/** What is handed to the collector with the source; nothing at all while there is nothing to hold or let go. */
export function fanWish(s: Pick<Row, 'fansOn' | 'fansPercent' | 'fansSetAt'>, last: FanReport | undefined): { percent: number; set: number; held: boolean } | undefined {
  const held = last?.state === 'manual', set = s.fansSetAt?.getTime() ?? 0
  if (s.fansOn) return { percent: s.fansPercent, set, held }
  return held ? { percent: 0, set, held } : undefined
}

export function fanState(s: Row, last: FanReport | undefined, now: number): Pick<FanControl, 'state' | 'floor' | 'detail'> {
  const plain = { floor: false, detail: '' }
  if (!s.fansOn) return { state: 'off', ...plain }
  if (!['ok', 'limited'].includes(s.status)) return { state: 'silent', ...plain }
  const fresh = now - (s.fansSetAt?.getTime() ?? 0) < ANSWER_MS
  if (!last) return { state: fresh ? 'waiting' : 'old', ...plain }
  // the answer to the asking before this one
  if (fresh && (last.state === 'auto' || last.state === 'manual') && last.percent !== s.fansPercent && !last.floor) return { state: 'waiting', ...plain }
  return { state: last.state, floor: last.floor, detail: last.detail }
}

const pick = { id: true, status: true, fansOn: true, fansPercent: true, fansSetAt: true, collector: { select: { hostname: true, name: true } } } as const
const sourceOf = (agentId: string) => prisma.source.findFirst({ where: { hostId: agentId, kind: 'bmc' }, orderBy: { createdAt: 'asc' }, select: pick })

export async function fansOf(agentId: string): Promise<FanControl> {
  const s = await sourceOf(agentId)
  if (!s) return { state: 'no-source', on: false, percent: 0, floor: false, detail: '', collector: '', set: 0 }
  return {
    ...fanState(s, (await readSource(s.id))?.fans, Date.now()),
    on: s.fansOn, percent: s.fansPercent, collector: s.collector.name?.trim() || s.collector.hostname, set: s.fansSetAt?.getTime() ?? 0,
  }
}

/** What a person may ask for: the switch, or a speed while it is on. */
export function validFans(body: unknown): { on: boolean; percent: number } | null {
  const o = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>
  if (o.on === false) return { on: false, percent: 0 }
  const p = o.percent
  if (o.on !== true || typeof p !== 'number' || !Number.isInteger(p) || (p !== 0 && (p < FANS_MIN || p > 100))) return null
  return { on: true, percent: p }
}

export async function setFans(agentId: string, ask: { on: boolean; percent: number }, by: string): Promise<FanControl | null> {
  const s = await sourceOf(agentId)
  if (!s) return null
  await prisma.source.update({ where: { id: s.id }, data: { fansOn: ask.on, fansPercent: ask.percent, fansSetAt: new Date(), fansBy: by } })
  return fansOf(agentId)
}
