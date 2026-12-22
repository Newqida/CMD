// Fan speed of a server, set through its management controller (agent/fans.go): by the agent on that very server, which
// asks the controller from inside, or by the collector of its site over the network. Which of the two — the one that can.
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
  /** found out beforehand: it would work; it would not, and `why`; nothing heard yet */
  able: 'yes' | 'no' | 'unknown'
  why: 'unsupported' | 'refused' | 'not-allowed' | 'error' | 'silent' | null
  /** the agent on the server itself does it, not a collector over the network */
  inside: boolean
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

const FAN_STATES = ['ready', 'auto', 'manual', 'hot', 'not-allowed', 'unsupported', 'refused', 'error'] as const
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
  // the answer from before the switch was turned on
  if (last.state === 'ready') return { state: fresh ? 'waiting' : 'silent', ...plain }
  return { state: last.state, floor: last.floor, detail: last.detail }
}

const pick = { id: true, hostId: true, address: true, status: true, fansOn: true, fansPercent: true, fansSetAt: true, collector: { select: { hostname: true, name: true } } } as const
const GOOD = ['ready', 'auto', 'manual', 'hot']

type Way = { row: { id: string; address: string; status: string; fansOn: boolean; fansPercent: number; fansSetAt: Date | null; collector: { hostname: string; name: string | null } }; last: FanReport | undefined }

/** Of the ways to one server's controller, the one to use: one that is on and works, then one that works, from inside first. */
export function bestWay<T extends Way>(ways: T[]): T | undefined {
  const rank = ({ row, last }: Way) => {
    const works = ['ok', 'limited'].includes(row.status) && GOOD.includes(last?.state ?? '')
    return (works ? 0 : 4) + (row.fansOn ? 0 : 2) + (row.address.startsWith('local:') ? 0 : 1)
  }
  return [...ways].sort((a, b) => rank(a) - rank(b))[0]
}

function control({ row: s, last }: Way): FanControl {
  const answers = ['ok', 'limited'].includes(s.status)
  const able = !answers || !last ? 'unknown' : GOOD.includes(last.state) ? 'yes' : 'no'
  return {
    ...fanState(s, last, Date.now()), able,
    why: able === 'no' ? last!.state as FanControl['why'] : able === 'unknown' && !answers && s.status !== 'waiting' ? 'silent' : null,
    // said while the switch is off as well: Modules shows why there is none
    ...(able === 'no' && last?.detail ? { detail: last.detail } : {}),
    inside: s.address.startsWith('local:'), on: s.fansOn, percent: s.fansPercent, collector: s.collector.name?.trim() || s.collector.hostname, set: s.fansSetAt?.getTime() ?? 0,
  }
}

const NONE: FanControl = { state: 'no-source', able: 'unknown', why: null, inside: false, on: false, percent: 0, floor: false, detail: '', collector: '', set: 0 }

async function waysTo(hostId?: string): Promise<Map<string, Way[]>> {
  const out = new Map<string, Way[]>()
  for (const row of await prisma.source.findMany({ where: { kind: 'bmc', hostId: hostId ?? { not: null } }, orderBy: { createdAt: 'asc' }, select: pick })) {
    out.set(row.hostId!, [...(out.get(row.hostId!) ?? []), { row, last: (await readSource(row.id))?.fans }])
  }
  return out
}

export async function fansOf(agentId: string): Promise<FanControl> {
  const way = bestWay((await waysTo(agentId)).get(agentId) ?? [])
  return way ? control(way) : NONE
}

/** The same for every server; one that has no controller to ask answers as such. */
export async function fansOfAll(): Promise<{ get(id: string): FanControl }> {
  const ways = await waysTo()
  return { get: (id) => { const way = bestWay(ways.get(id) ?? []); return way ? control(way) : NONE } }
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
  const ways = (await waysTo(agentId)).get(agentId) ?? [], way = bestWay(ways)
  if (!way) return null
  const at = { fansSetAt: new Date(), fansBy: by }
  // one hand at a time: whoever held the fans before lets go of them
  await prisma.source.updateMany({ where: { id: { in: ways.filter((w) => w !== way && w.row.fansOn).map((w) => w.row.id) } }, data: { fansOn: false, fansPercent: 0, ...at } })
  await prisma.source.update({ where: { id: way.row.id }, data: { fansOn: ask.on, fansPercent: ask.percent, ...at } })
  return fansOf(agentId)
}
