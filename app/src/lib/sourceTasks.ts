// What a person asked CMD to do on a machine a collector reads: a port of a switch changed (agent/switchset.go), the
// power of a server through its iDRAC / iLO (agent/bmcpower.go). The hub never reaches those machines itself: it writes
// the task down, the collector takes it with its next round — seconds — and says what came of it. A task nobody took in
// time is over: a server must not restart an hour later because a collector came back.
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { SwitchPort } from '@/lib/sourceStore'

export const POWER_ACTIONS = ['on', 'off', 'restart', 'force'] as const
export type PowerAction = (typeof POWER_ACTIONS)[number]
/** what a person may change of one port; what is absent stays as it is */
export interface PortAsk { admin?: boolean; alias?: string; vlan?: number; poe?: boolean }
export type TaskKind = 'port' | 'power'

/** how long a task waits for its collector: a slow controller is asked for every ten minutes at worst, but a task wakes it */
export const TASK_LIFE_MS: Record<TaskKind, number> = { port: 3 * 60_000, power: 5 * 60_000 }
const ANSWERS: Record<TaskKind, readonly string[]> = {
  port: ['done', 'refused', 'not-allowed', 'own-port', 'unsupported', 'error'],
  power: ['done', 'refused', 'not-allowed', 'unsupported', 'error'],
}

/** the first agent that carries tasks out */
const TASKS_SINCE = [0, 8]
export function takesTasks(version: string | null): boolean {
  const [a = 0, b = 0] = (version ?? '').split('.').map((x) => Number.parseInt(x, 10) || 0)
  return a > TASKS_SINCE[0] || (a === TASKS_SINCE[0] && b >= TASKS_SINCE[1])
}

export interface TaskView {
  id: string; port: number | null; ask: PortAsk | { action: PowerAction }
  /** waiting; late — nobody took it in time; the rest is the collector's word */
  state: string; detail: string; by: string; at: string
}

interface Row { id: string; kind: string; port: number | null; ask: unknown; state: string; detail: string | null; createdBy: string | null; createdAt: Date }

export const isLate = (r: Pick<Row, 'kind' | 'state' | 'createdAt'>, now = Date.now()) =>
  r.state === 'waiting' && now - r.createdAt.getTime() > TASK_LIFE_MS[r.kind as TaskKind]

const view = (r: Row): TaskView => ({
  id: r.id, port: r.port, ask: r.ask as TaskView['ask'], state: isLate(r) ? 'late' : r.state,
  detail: r.detail ?? '', by: r.createdBy ?? '', at: r.createdAt.toISOString(),
})

const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})

/** A change of one port as a form sends it, or null. Only real changes are kept: what the port has already is not asked for. */
export function validPort(body: unknown, port: SwitchPort | undefined): PortAsk | null {
  if (!port) return null
  const o = obj(body), out: PortAsk = {}
  if (o.admin !== undefined) { if (typeof o.admin !== 'boolean') return null; if (o.admin !== port.admin) out.admin = o.admin }
  if (o.alias !== undefined) {
    if (typeof o.alias !== 'string') return null
    const alias = o.alias.trim()
    // the same bounds as on the switch: 64 bytes, nothing that is not a character
    if (Buffer.byteLength(alias) > 64 || /[\x00-\x1f\x7f]/.test(alias)) return null
    if (alias !== port.alias) out.alias = alias
  }
  if (o.vlan !== undefined) {
    if (!Number.isInteger(o.vlan) || (o.vlan as number) < 1 || (o.vlan as number) > 4094) return null
    if (o.vlan !== port.vlan) out.vlan = o.vlan as number
  }
  if (o.poe !== undefined) { if (typeof o.poe !== 'boolean' || port.poe === undefined) return null; if (o.poe !== (port.poe !== 'off')) out.poe = o.poe }
  return Object.keys(out).length ? out : null
}

/** what would cut the collector itself off is refused here already; the collector refuses it as well */
export const cutsOff = (ask: PortAsk, port: SwitchPort) => port.own === true && (ask.admin === false || ask.vlan !== undefined || ask.poe === false)

export async function askTask(sourceId: string, kind: TaskKind, ask: PortAsk | { action: PowerAction }, by: string, port?: number): Promise<TaskView> {
  // the last word counts: what is still waiting for the same port, or the same server, is dropped
  await prisma.sourceTask.updateMany({ where: { sourceId, kind, state: 'waiting', port: port ?? null }, data: { state: 'dropped', doneAt: new Date() } })
  return view(await prisma.sourceTask.create({ data: { sourceId, kind, port: port ?? null, ask: { ...ask } as Prisma.InputJsonObject, createdBy: by.slice(0, 64) } }))
}

export interface Wishes { port?: PortAsk & { id: string; index: number }; power?: { id: string; action: PowerAction } }

/** What each source's collector is to do now: the oldest that waits, one at a time. */
export async function taskWishes(sourceIds: string[], now = Date.now()): Promise<Map<string, Wishes>> {
  const out = new Map<string, Wishes>()
  if (!sourceIds.length) return out
  const rows = await prisma.sourceTask.findMany({
    where: { sourceId: { in: sourceIds }, state: 'waiting', createdAt: { gt: new Date(now - Math.max(...Object.values(TASK_LIFE_MS))) } }, orderBy: { createdAt: 'asc' },
  })
  for (const r of rows) {
    if (isLate(r, now)) continue
    const w = out.get(r.sourceId) ?? {}
    if (r.kind === 'port' && r.port !== null) w.port ??= { ...(r.ask as PortAsk), id: r.id, index: r.port }
    if (r.kind === 'power') w.power ??= { id: r.id, action: (r.ask as { action: PowerAction }).action }
    out.set(r.sourceId, w)
  }
  return out
}

/** The collector's word on a task of this source. It repeats it every round: only the first is written down. */
export async function takeTaskReport(sourceId: string, kind: TaskKind, report: unknown): Promise<void> {
  const o = obj(report)
  const state = ANSWERS[kind].find((s) => s === o.state)
  if (typeof o.id !== 'string' || o.id.length > 40 || !state) return
  await prisma.sourceTask.updateMany({
    where: { id: o.id, sourceId, kind, state: 'waiting' },
    data: { state, detail: typeof o.detail === 'string' ? o.detail.slice(0, 300) : null, doneAt: new Date() },
  })
}

/** the last tasks of a source, newest first */
export async function tasksOf(sourceId: string, kind: TaskKind, take = 20): Promise<TaskView[]> {
  return (await prisma.sourceTask.findMany({ where: { sourceId, kind, state: { not: 'dropped' } }, orderBy: { createdAt: 'desc' }, take })).map(view)
}

/** A month of them is history enough. */
export const forgetOldTasks = () => prisma.sourceTask.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 30 * 86_400_000) } } })
