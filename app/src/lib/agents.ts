// Agents: servers that report to the hub by themselves (agent/ — one static Go binary).
//
// Identity, the short version:
//   1. an admin creates an enrolment token for a site (single-use or for N servers, expires);
//   2. the installer passes it once, the agent exchanges it for a token of its own;
//   3. from then on the agent sends its own token, and a lost server is revoked on its own.
// Only the sha256 of every token is stored, so the database holds nothing that can be replayed.
// The hub never sends a command: an agent only ever gets an answer to its own call.
import { createHash, randomBytes } from 'crypto'
import { prisma } from './prisma'
import { defaultSite } from './sites'

// the prefixes are what makes a token recognisable in a log or a paste; they are not a secret
const ENROL_PREFIX = 'cmd-enrol-'
const AGENT_PREFIX = 'cmd-agent-'

const ENROL_BYTES = 16
const AGENT_BYTES = 24
const DEFAULT_HOURS = 24
export const MAX_HOURS = 24 * 30
export const MAX_USES = 500
const HOSTNAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/

const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

export type EnrolFailure = 'bad-token' | 'expired' | 'used-up' | 'revoked' | 'bad-hostname'

export interface EnrolResult {
  ok: true
  agentToken: string
  agent: { id: string; hostname: string; site: string | null }
}

/** Creates an enrolment token. The plaintext is returned once — only its hash is stored. */
export async function createEnrolToken(opts: {
  label?: string
  site?: string
  /** the site servers enrolled with this invitation belong to; omitted — the site CMD was installed for */
  siteId?: number | null
  maxUses?: number
  hours?: number
  createdBy?: string
}): Promise<{ token: string; id: string; expiresAt: Date }> {
  const token = ENROL_PREFIX + randomBytes(ENROL_BYTES).toString('hex')
  const hours = clamp(opts.hours ?? DEFAULT_HOURS, 1, MAX_HOURS)
  const expiresAt = new Date(Date.now() + hours * 3600_000)
  const row = await prisma.enrolToken.create({
    data: {
      tokenHash: hashToken(token),
      label: opts.label?.slice(0, 64) || null,
      site: opts.site?.slice(0, 64) || null,
      siteId: opts.siteId ?? null,
      maxUses: clamp(opts.maxUses ?? 1, 1, MAX_USES),
      expiresAt,
      createdBy: opts.createdBy?.slice(0, 64) || null,
    },
    select: { id: true },
  })
  return { token, id: row.id, expiresAt }
}

/** Exchanges an enrolment token for the agent's own token. Re-enrolling the same hostname re-keys it. */
export async function enrolAgent(input: {
  token: string
  hostname: string
  os?: string
  version?: string
  ip?: string
}): Promise<EnrolResult | { ok: false; reason: EnrolFailure }> {
  if (!HOSTNAME.test(input.hostname)) return { ok: false, reason: 'bad-hostname' }
  const row = await prisma.enrolToken.findUnique({ where: { tokenHash: hashToken(input.token) } })
  if (!row) return { ok: false, reason: 'bad-token' }
  if (row.revokedAt) return { ok: false, reason: 'revoked' }
  if (row.expiresAt.getTime() < Date.now()) return { ok: false, reason: 'expired' }
  if (row.uses >= row.maxUses) return { ok: false, reason: 'used-up' }

  const agentToken = AGENT_PREFIX + randomBytes(AGENT_BYTES).toString('hex')
  // the invitation says which site this server belongs to; an older invitation says nothing, and then it is
  // the site CMD was installed for
  const siteId = row.siteId ?? (await defaultSite())?.id ?? null
  const data = {
    tokenHash: hashToken(agentToken),
    os: input.os?.slice(0, 64) || null,
    version: input.version?.slice(0, 32) || null,
    site: row.site,
    siteRefId: siteId,
    lastIp: input.ip?.slice(0, 64) || null,
    revokedAt: null,
    revokedBy: null,
  }
  const [agent] = await prisma.$transaction([
    prisma.agent.upsert({
      where: { hostname: input.hostname },
      update: data,
      create: { hostname: input.hostname, ...data },
      select: { id: true, hostname: true, site: true },
    }),
    prisma.enrolToken.update({ where: { id: row.id }, data: { uses: { increment: 1 } } }),
  ])
  return { ok: true, agentToken, agent }
}

/** The agent behind a Bearer token, or null when it is unknown or revoked. */
export async function agentByToken(token: string): Promise<{ id: string; hostname: string; site: string | null } | null> {
  if (!token.startsWith(AGENT_PREFIX)) return null
  const agent = await prisma.agent.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, hostname: true, site: true, revokedAt: true },
  })
  if (!agent || agent.revokedAt) return null
  return { id: agent.id, hostname: agent.hostname, site: agent.site }
}

/** Remembers that this agent called, and what it is running. */
export async function touchAgent(id: string, info: { version?: string; os?: string; ip?: string }): Promise<void> {
  await prisma.agent.update({
    where: { id },
    data: {
      lastSeenAt: new Date(),
      ...(info.version ? { version: info.version.slice(0, 32) } : {}),
      ...(info.os ? { os: info.os.slice(0, 64) } : {}),
      ...(info.ip ? { lastIp: info.ip.slice(0, 64) } : {}),
    },
  })
}

/** Refused from now on: the token stays in the database so the history of the server is kept. */
export async function revokeAgent(id: string, by: string): Promise<boolean> {
  const done = await prisma.agent.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: by.slice(0, 64) } })
  return done.count > 0
}

export async function revokeEnrolToken(id: string): Promise<boolean> {
  const done = await prisma.enrolToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } })
  return done.count > 0
}

export async function listAgents() {
  return prisma.agent.findMany({
    orderBy: [{ revokedAt: 'asc' }, { hostname: 'asc' }],
    select: { id: true, hostname: true, name: true, version: true, os: true, site: true, siteRefId: true, siteRef: { select: { id: true, name: true } }, deviceId: true, enrolledAt: true, lastSeenAt: true, lastIp: true, revokedAt: true, revokedBy: true },
  })
}

/** What this server is called: its own name when one was given, the hostname otherwise. */
export function serverLabel(a: { name?: string | null; hostname: string }): string {
  return a.name?.trim() || a.hostname
}

/** Rename a server or move it to another location. An empty value clears the field back to the default.
 *  Only these two fields are editable: everything else about an agent is reported by the agent itself. */
export async function updateAgent(id: string, patch: {
  name?: string | null
  site?: string | null
  /** moving the server to another site; null puts it outside every site, which only an unlimited admin sees */
  siteId?: number | null
}): Promise<boolean> {
  const data: { name?: string | null; site?: string | null; siteRefId?: number | null } = {}
  if (patch.name !== undefined) data.name = patch.name?.trim() || null
  if (patch.site !== undefined) data.site = patch.site?.trim() || null
  if (patch.siteId !== undefined) data.siteRefId = patch.siteId
  if (Object.keys(data).length === 0) return false
  const r = await prisma.agent.updateMany({ where: { id }, data })
  return r.count > 0
}

/** The site a server belongs to now, or undefined when there is no such server. */
export async function agentSite(id: string): Promise<number | null | undefined> {
  const row = await prisma.agent.findUnique({ where: { id }, select: { siteRefId: true } })
  return row ? row.siteRefId : undefined
}

/** Tokens without their hash: what they are for, how many servers are left, when they run out. */
export async function listEnrolTokens() {
  return prisma.enrolToken.findMany({
    orderBy: { createdAt: 'desc' },
    select: { id: true, label: true, site: true, siteId: true, siteRef: { select: { name: true } }, maxUses: true, uses: true, expiresAt: true, createdBy: true, createdAt: true, revokedAt: true },
  })
}

/** Takes the client address from the proxy header; the handler never trusts it for a decision. */
export const callerIp = (headers: Headers): string | undefined =>
  headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)))
