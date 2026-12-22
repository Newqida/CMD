// Turning a server on, off or over through its iDRAC / iLO, and the controller kept in reserve.
//
// A server that reports for itself reads its controller from inside, and that is enough while it runs. When it falls, its
// agent falls with it — and then the same controller is reached over the network by the collector of the site. So the
// network login is only checked now and then while the agent speaks (`rest`), and is read in full once it falls silent.
import { prisma } from '@/lib/prisma'
import { readSource } from '@/lib/sourceStore'
import { askTask, takesTasks, tasksOf, type PowerAction, type TaskView } from '@/lib/sourceTasks'

const LOCAL = 'local:'
/** a server not heard of for this long is taken for silent */
export const SILENT_MS = 3 * 60_000
/** …and this long before it is turned on by itself, at most once in that long */
export const AUTO_AFTER_MS = 5 * 60_000
export const AUTO_EVERY_MS = 60 * 60_000

interface BmcRow { id: string; address: string; status: string; fansOn: boolean; autoOn: boolean; hostId: string | null; lastOkAt: Date | null }

/** May this controller rest: its server tells the same from inside, and nobody holds the fans through this login. */
export function mayRest(s: Pick<BmcRow, 'address' | 'fansOn' | 'hostId'>, inside: { hostId: string | null; lastOkAt: Date | null }[], now = Date.now()): boolean {
  if (s.address.startsWith(LOCAL) || s.fansOn || !s.hostId) return false
  return inside.some((x) => x.hostId === s.hostId && x.lastOkAt !== null && now - x.lastOkAt.getTime() < SILENT_MS)
}

/** Should the server be turned on now without being asked: it is wanted, the server has been silent, the controller has just
 *  said that it is off, nobody turned it off in CMD, and it was not tried within the hour. */
export function shouldTurnOn(s: { autoOn: boolean; power: boolean | null; checkedAt: number; silentSince: number | null }, last: { action: PowerAction; at: number; state: string } | null, now = Date.now()): boolean {
  if (!s.autoOn || s.power !== false || now - s.checkedAt > SILENT_MS) return false
  if (s.silentSince !== null && now - s.silentSince < AUTO_AFTER_MS) return false
  if (!last) return true
  // turned off here on purpose: it stays off until somebody turns it on
  if (last.action === 'off' && last.state === 'done') return false
  return now - last.at > AUTO_EVERY_MS
}

export interface PowerControl {
  /** none — no controller is read over the network; only the network way works when the server itself is down;
   *  old — the collector's agent does not know how */
  state: 'none' | 'ready' | 'silent' | 'waiting' | 'old'
  on: boolean | null
  /** the controller is checked now and then: the server tells about itself */
  resting: boolean
  autoOn: boolean
  /** ipmi knows no soft restart */
  via: 'redfish' | 'ipmi' | null
  collector: string; address: string; checkedAt: string | null; detail: string
  last: TaskView | null
}

const pick = { id: true, address: true, status: true, detail: true, fansOn: true, autoOn: true, hostId: true, lastOkAt: true, checkedAt: true, collector: { select: { hostname: true, name: true, version: true } } } as const
const wayTo = async (hostId: string) => {
  const rows = await prisma.source.findMany({ where: { kind: 'bmc', hostId }, orderBy: { createdAt: 'asc' }, select: pick })
  const net = rows.filter((r) => !r.address.startsWith(LOCAL))
  return { rows, way: net.find((r) => r.status === 'ok') ?? net[0] }
}

export async function powerOf(hostId: string): Promise<PowerControl> {
  const { rows, way } = await wayTo(hostId)
  if (!way) return { state: 'none', on: null, resting: false, autoOn: false, via: null, collector: '', address: '', checkedAt: null, detail: '', last: null }
  const [stored, [last = null]] = await Promise.all([readSource(way.id), tasksOf(way.id, 'power', 1)])
  return {
    state: !takesTasks(way.collector.version) ? 'old' : way.status === 'ok' ? 'ready' : way.status === 'waiting' ? 'waiting' : 'silent',
    on: way.status === 'ok' ? stored?.bmc?.power ?? null : null, resting: mayRest(way, rows.filter((r) => r.address.startsWith(LOCAL))), autoOn: way.autoOn, via: stored?.bmc?.via ?? null,
    collector: way.collector.name?.trim() || way.collector.hostname, address: way.address, checkedAt: way.checkedAt?.toISOString() ?? null, detail: way.detail ?? '', last,
  }
}

export async function askPower(hostId: string, action: PowerAction, by: string): Promise<PowerControl | null> {
  const { way } = await wayTo(hostId)
  if (!way) return null
  await askTask(way.id, 'power', { action }, by)
  return powerOf(hostId)
}

export async function setAutoOn(hostId: string, on: boolean): Promise<PowerControl | null> {
  const { way } = await wayTo(hostId)
  if (!way) return null
  await prisma.source.update({ where: { id: way.id }, data: { autoOn: on } })
  return powerOf(hostId)
}

/** Called with every answer of a controller read over the network: turns on what was found switched off. */
export async function turnOnIfOff(sourceId: string, power: boolean | null, now = Date.now()): Promise<boolean> {
  if (power !== false) return false
  const s = await prisma.source.findUnique({ where: { id: sourceId }, select: { autoOn: true, hostId: true, host: { select: { lastSeenAt: true } } } })
  if (!s?.autoOn) return false
  const [last] = await tasksOf(sourceId, 'power', 1)
  const seen = s.host?.lastSeenAt?.getTime() ?? null
  if (!shouldTurnOn({ autoOn: true, power, checkedAt: now, silentSince: seen }, last ? { action: (last.ask as { action: PowerAction }).action, at: Date.parse(last.at), state: last.state } : null, now)) return false
  await askTask(sourceId, 'power', { action: 'on' }, 'CMD')
  return true
}
