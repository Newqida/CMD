// Updating an agent from the hub.
//
// The hub cannot reach a server and never sends it a command. It writes down which set of files that server should have;
// the agent hears it in the answer to its next report (disks — two minutes, a collector — seconds), and its own machine
// starts the updater it has (agent/selfupdate.go). An agent older than 0.7.0 does not listen: that one is updated by hand
// once more. `cmd-agent update off` on the machine forbids it there for good.

import { prisma } from '@/lib/prisma'
import { bundleRevision, isBehind, offered, PLATFORMS } from '@/lib/agentBundle'

export const LISTENS_SINCE = '0.7.0'
/** a request nobody took is let go of: a server switched on in a month is not to be surprised by it */
export const UPDATE_LIFE_MS = 24 * 3600_000
/** after this the page stops saying "on its way" */
export const UPDATE_SLOW_MS = 15 * 60_000

const newer = (a: string, b: string) => a.localeCompare(b, 'en', { numeric: true }) >= 0
/** does this agent hear a wish of the hub: it knows its set of files (Linux, installed from the hub) and is new enough */
export const listens = (a: { version: string | null; revision: string | null }): boolean => Boolean(a.revision && a.version && newer(a.version, LISTENS_SINCE))

export type UpdateState = 'none' | 'asked' | 'slow'
export function updateState(a: { revision: string | null; updateTo: string | null; updateAskedAt: Date | null }, now = Date.now()): UpdateState {
  if (!a.updateTo || !a.updateAskedAt || a.revision === a.updateTo) return 'none'
  const age = now - a.updateAskedAt.getTime()
  return age > UPDATE_LIFE_MS ? 'none' : age > UPDATE_SLOW_MS ? 'slow' : 'asked'
}

/** What is said to the agent with the answer to its report; nothing while nobody asked. */
export async function updateWish(id: string): Promise<{ update?: string }> {
  const a = await prisma.agent.findUnique({ where: { id }, select: { version: true, revision: true, updateTo: true, updateAskedAt: true } })
  if (!a?.updateTo || updateState(a) === 'none') return {}
  // an updater that failed is started again now and then, not with every report
  if (Date.now() - (handed.get(id) ?? 0) < HAND_AGAIN_MS) return {}
  // done: an arm64 server has a set of its own name, so "is it behind" decides and not the name that was asked for
  if (!isBehind(a, await offered())) {
    await prisma.agent.update({ where: { id }, data: { updateTo: null } })
    return {}
  }
  handed.set(id, Date.now())
  return { update: a.updateTo }
}
const HAND_AGAIN_MS = 10 * 60_000
const handed = new Map<string, number>()

/** Asks these agents to update; answers which of them were asked. */
export async function askUpdate(ids: string[], by: string): Promise<string[]> {
  const hub = await offered()
  const revs = new Map<string, string>()
  for (const p of PLATFORMS) { const r = await bundleRevision(p); if (r) revs.set(p, r) }
  const list = await prisma.agent.findMany({ where: { id: { in: ids }, revokedAt: null }, select: { id: true, version: true, revision: true } })
  const asked: string[] = []
  for (const a of list) {
    if (!listens(a) || !isBehind(a, hub)) continue
    // the agent compares it with its own set and asks the hub for the one of its platform by itself: any of ours will do
    const to = revs.get('linux-amd64') ?? hub.revisions[0]
    if (!to) continue
    await prisma.agent.update({ where: { id: a.id }, data: { updateTo: to, updateAskedAt: new Date(), updateBy: by.slice(0, 64) } })
    handed.delete(a.id)
    asked.push(a.id)
  }
  return asked
}
