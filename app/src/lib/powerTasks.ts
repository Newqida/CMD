// Power at a site CMD cannot reach into — the one place that decides who may ask and who may act.
//
// The hub never opens a connection to a site; the agent calls out. So a power request is a row in
// `power_tasks` that the site's collector picks up on its next call, carries out against the BMC and
// reports back. The table is the channel and the journal at once.
//
// Three rules live here, and nothing else is allowed to re-decide them:
//   1. Who may ask — an admin who may control that site (lib/access.ts), and only with the exact phrase
//      naming the site, so "restart" cannot be clicked into the wrong place.
//   2. Who may act — a collector the hub granted power to, which proved itself with its client certificate
//      as well as its token. A token alone is not enough for power, by design: a copied token is a
//      plausible accident, a copied token with the matching private key is not.
//   3. How long an ask is good for — minutes. A power action that arrives late is worse than one that
//      never arrives, so an untaken row expires instead of waiting for the agent to come back from a week
//      of downtime.
import { prisma } from './prisma'
import type { AgentIdentity } from './agents'
import type { AgentAuthOk } from './agentAuth'

/** What can be asked of the iron. Deliberately short: no firmware updates, no boot order, no console. */
export const POWER_ACTIONS = ['off', 'restart', 'on'] as const
export type PowerAction = (typeof POWER_ACTIONS)[number]

export function isPowerAction(v: unknown): v is PowerAction {
  return typeof v === 'string' && (POWER_ACTIONS as readonly string[]).includes(v)
}

/** An untaken row is no use after this: the person who asked has long moved on. */
export const TASK_TTL_MS = 5 * 60 * 1000
/** A row an agent took but never reported on. Long enough for a graceful shutdown to be attempted. */
export const TAKEN_TTL_MS = 15 * 60 * 1000

const WORD: Record<PowerAction, string> = { off: 'POWEROFF', restart: 'RESTART', on: 'POWERON' }

/**
 * The phrase the person has to type, naming what happens and where. The site's own name is in it on
 * purpose: the mistake worth preventing is not "clicked the wrong button", it is "right button, wrong
 * site". Not translated — it is typed verbatim, and a phrase that changes with the interface language
 * would be a different phrase for every colleague.
 */
export function confirmPhrase(action: PowerAction, siteName: string): string {
  return `${WORD[action]} ${siteName}`
}

export interface PowerGrant {
  ok: boolean
  /** why not, for the log on this side — never for the answer to the caller */
  reason?: 'not-collector' | 'not-granted' | 'token-only'
}

/**
 * Whether this agent may be handed power rows at all. Pure, so the rule is covered by tests without a
 * database or a certificate.
 */
export function mayCarryOutPower(
  agent: Pick<AgentIdentity, 'isCollector'> & { mayPower: boolean },
  how: AgentAuthOk['how'],
): PowerGrant {
  if (!agent.isCollector) return { ok: false, reason: 'not-collector' }
  if (!agent.mayPower) return { ok: false, reason: 'not-granted' }
  // the right of power rests on the certificate, not on the token alone
  if (how !== 'cert+token') return { ok: false, reason: 'token-only' }
  return { ok: true }
}

export interface NewPowerTask {
  siteId: number
  collectorId: string
  target: string
  label: string
  action: PowerAction
  requestedBy: string
}

/** Writes the ask. The row is the whole channel: nothing is sent anywhere. */
export async function createPowerTask(t: NewPowerTask) {
  return prisma.powerTask.create({
    data: {
      siteId: t.siteId,
      collectorId: t.collectorId,
      target: t.target,
      label: t.label,
      action: t.action,
      requestedBy: t.requestedBy,
      expiresAt: new Date(Date.now() + TASK_TTL_MS),
    },
  })
}

/**
 * Marks the rows nobody got to in time. Called before every read and every claim, so a stale row can
 * never be carried out: the alternative — a background sweeper — would leave a window where it still can.
 */
export async function expireStalePowerTasks(now = new Date()) {
  const [untaken, abandoned] = await Promise.all([
    prisma.powerTask.updateMany({
      where: { status: 'pending', expiresAt: { lt: now } },
      data: { status: 'expired', finishedAt: now, detail: 'nobody picked it up in time' },
    }),
    prisma.powerTask.updateMany({
      where: { status: 'taken', takenAt: { lt: new Date(now.getTime() - TAKEN_TTL_MS) } },
      data: { status: 'failed', finishedAt: now, detail: 'the agent took it and never said what happened' },
    }),
  ])
  return untaken.count + abandoned.count
}

export interface ClaimedPowerTask {
  id: string
  target: string
  action: PowerAction
}

/**
 * Hands this collector one row to carry out, oldest first, and marks it taken in the same breath.
 *
 * `updateMany` with the status in the filter is what makes that atomic: two calls racing each other cannot
 * both get the same row, because the second one updates nothing. One row per call on purpose — an agent
 * that is about to power a machine off should not be holding a list.
 */
export async function claimPowerTask(collectorId: string, how: string): Promise<ClaimedPowerTask | null> {
  await expireStalePowerTasks()
  const next = await prisma.powerTask.findFirst({
    where: { collectorId, status: 'pending' },
    orderBy: { requestedAt: 'asc' },
    select: { id: true, target: true, action: true },
  })
  if (!next) return null
  const taken = await prisma.powerTask.updateMany({
    where: { id: next.id, status: 'pending' },
    data: { status: 'taken', takenAt: new Date(), how },
  })
  if (taken.count === 0) return null // somebody else got it first
  return { id: next.id, target: next.target, action: next.action as PowerAction }
}

/** What the agent says happened. Only the collector that took the row may close it. */
export async function finishPowerTask(
  collectorId: string,
  id: string,
  ok: boolean,
  detail: string,
): Promise<boolean> {
  const done = await prisma.powerTask.updateMany({
    where: { id, collectorId, status: 'taken' },
    data: { status: ok ? 'done' : 'failed', finishedAt: new Date(), detail: detail.slice(0, 2000) },
  })
  return done.count > 0
}

export interface JournalEntry {
  id: string
  label: string
  target: string
  action: string
  status: string
  requestedBy: string
  requestedAt: string
  finishedAt: string | null
  how: string | null
  detail: string | null
}

/** The journal of one site: who asked for what, and what came of it. */
export async function powerJournal(siteId: number, take = 25): Promise<JournalEntry[]> {
  await expireStalePowerTasks()
  const rows = await prisma.powerTask.findMany({
    where: { siteId },
    orderBy: { requestedAt: 'desc' },
    take,
  })
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    target: r.target,
    action: r.action,
    status: r.status,
    requestedBy: r.requestedBy,
    requestedAt: r.requestedAt.toISOString(),
    finishedAt: r.finishedAt?.toISOString() ?? null,
    how: r.how,
    detail: r.detail,
  }))
}
