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
import { removePeer } from './vpn'
import { defaultSite } from './sites'
import { isBehind, offered } from './agentBundle'
import { listens, updateState } from './agentUpdate'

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
  /** a collector: the agent this enrols may also report other machines of its site */
  collector?: boolean
  /** power as well as reading: the collector this enrols may switch its site's iron off and on */
  power?: boolean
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
      collector: opts.collector === true,
      // power without collecting would be a right over machines the agent never looks at
      power: opts.collector === true && opts.power === true,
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
    isCollector: row.collector,
    // the hub's half of the right of power; the machine's own administrator still has to turn it on there
    mayPower: row.collector && row.power,
    os: input.os?.slice(0, 64) || null,
    version: input.version?.slice(0, 32) || null,
    site: row.site,
    siteRefId: siteId,
    lastIp: input.ip?.slice(0, 64) || null,
    // a host that was collected and now enrols speaks for itself from here on
    collectorId: null,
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

export interface AgentIdentity {
  id: string
  hostname: string
  site: string | null
  isCollector: boolean
  siteRefId: number | null
  /** this agent authenticates with a client certificate as well as its token */
  mtls: boolean
  /** sha256 of the certificate the hub issued to it, when there is one */
  certFingerprint: string | null
}

/** The agent behind a Bearer token, or null when it is unknown or revoked. */
export async function agentByToken(token: string): Promise<AgentIdentity | null> {
  if (!token.startsWith(AGENT_PREFIX)) return null
  const agent = await prisma.agent.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true, hostname: true, site: true, isCollector: true, siteRefId: true, revokedAt: true,
      mtls: true, certFingerprint: true,
    },
  })
  if (!agent || agent.revokedAt) return null
  return {
    id: agent.id,
    hostname: agent.hostname,
    site: agent.site,
    isCollector: agent.isCollector,
    siteRefId: agent.siteRefId,
    mtls: agent.mtls,
    certFingerprint: agent.certFingerprint,
  }
}

/**
 * Remembers the certificate just issued to an agent. Writing it also turns mTLS on for that agent: from
 * the next call on it is expected to present this certificate, and a call without it is refused.
 */
export async function setAgentCert(id: string, cert: {
  fingerprint: string
  serial: string
  notAfter: Date
}): Promise<void> {
  await prisma.agent.update({
    where: { id },
    data: {
      certFingerprint: cert.fingerprint,
      certSerial: cert.serial,
      certIssuedAt: new Date(),
      certNotAfter: cert.notAfter,
      mtls: true,
    },
  })
}

/**
 * Back to token only: the agent says it cannot do mTLS (a proxy that opens TLS sits in the way), so the
 * certificate is forgotten rather than kept as a half-truth the hub would go on expecting.
 */
export async function clearAgentCert(id: string): Promise<void> {
  await prisma.agent.update({
    where: { id },
    data: { certFingerprint: null, certSerial: null, certIssuedAt: null, certNotAfter: null, mtls: false },
  })
}

/**
 * A host a collector reports. It gets a row like any other server — the map, the server list and the
 * registry's discovery then see it without knowing how it arrived — but no token: it never calls CMD, so
 * there is nothing for it to authenticate with, and this row gives it no rights of its own.
 *
 * The site and the location come from the collector: it is the machine that knows where it is standing.
 * A hostname that already belongs to an enrolled server is left alone — a server that speaks for itself is
 * never overwritten by what somebody else says about it.
 */
export async function recordCollectedHost(input: {
  collector: { id: string; site: string | null; siteRefId: number | null }
  hostname: string
  os?: string
  version?: string
}): Promise<{ id: string; created: boolean } | { ok: false; reason: 'bad-hostname' | 'own-agent' }> {
  if (!HOSTNAME.test(input.hostname)) return { ok: false, reason: 'bad-hostname' }
  const existing = await prisma.agent.findUnique({
    where: { hostname: input.hostname },
    select: { id: true, tokenHash: true, collectorId: true },
  })
  if (existing && existing.tokenHash) return { ok: false, reason: 'own-agent' }

  const data = {
    collectorId: input.collector.id,
    site: input.collector.site,
    siteRefId: input.collector.siteRefId,
    os: input.os?.slice(0, 64) || null,
    version: input.version?.slice(0, 32) || null,
    lastSeenAt: new Date(),
    revokedAt: null,
    revokedBy: null,
  }
  if (existing) {
    await prisma.agent.update({ where: { id: existing.id }, data })
    return { id: existing.id, created: false }
  }
  const row = await prisma.agent.create({
    data: { hostname: input.hostname, ...data },
    select: { id: true },
  })
  return { id: row.id, created: true }
}

/** Remembers that this agent called, and what it is running. */
export async function touchAgent(id: string, info: { version?: string; revision?: string | null; os?: string; ip?: string }): Promise<void> {
  await prisma.agent.update({
    where: { id },
    data: {
      lastSeenAt: new Date(),
      ...(info.version ? { version: info.version.slice(0, 32) } : {}),
      ...(info.revision !== undefined ? { revision: info.revision?.slice(0, 64) ?? null } : {}),
      ...(info.os ? { os: info.os.slice(0, 64) } : {}),
      ...(info.ip ? { lastIp: info.ip.slice(0, 64) } : {}),
    },
  })
}

/**
 * Refused from now on: the token stays in the database so the history of the server is kept.
 * Its place in the private link goes, though — being disbelieved and still being able to dial in is a
 * half-revocation nobody would expect from one button.
 */
export async function revokeAgent(id: string, by: string): Promise<boolean> {
  const done = await prisma.agent.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date(), revokedBy: by.slice(0, 64) } })
  if (done.count > 0) {
    await removePeer(id)
    // its place in the web terminal goes too: a revoked server is not somewhere CMD should still open a shell
    await prisma.terminalHost.deleteMany({ where: { agentId: id } })
  }
  return done.count > 0
}

export async function revokeEnrolToken(id: string): Promise<boolean> {
  const done = await prisma.enrolToken.updateMany({ where: { id, revokedAt: null }, data: { revokedAt: new Date() } })
  return done.count > 0
}

export async function listAgents() {
  return prisma.agent.findMany({
    orderBy: [{ revokedAt: 'asc' }, { hostname: 'asc' }],
    select: { id: true, hostname: true, name: true, version: true, revision: true, updateTo: true, updateAskedAt: true, os: true, site: true, siteRefId: true, siteRef: { select: { id: true, name: true, client: { select: { name: true } } } }, isCollector: true, collectorId: true, collector: { select: { hostname: true, name: true } }, deviceId: true, runsOnId: true, enrolledAt: true, lastSeenAt: true, lastIp: true, revokedAt: true, revokedBy: true, mtls: true, certNotAfter: true, chassisSerial: true, chassisUuid: true, vpnPeer: { select: { address: true } } },
  })
}

/**
 * The servers as Settings → Agents shows them: the rows above plus the registry device each one bound
 * itself to by its chassis serial, and the hostname of another server reporting the same iron.
 *
 * The device is looked up rather than joined because `deviceId` is a plain column: the registry and the
 * agents are separate halves of CMD, and a foreign key between them would make deleting a device a
 * question about servers.
 */
export async function listAgentsForSettings() {
  const [rows, hub] = await Promise.all([listAgents(), offered()])
  const deviceIds = [...new Set(rows.map((r) => r.deviceId).filter((id): id is number => id !== null))]
  const devices = deviceIds.length > 0
    ? await prisma.device.findMany({ where: { id: { in: deviceIds } }, select: { id: true, slug: true, name: true } })
    : []
  const byId = new Map(devices.map((d) => [d.id, { slug: d.slug, name: d.name }]))

  // the same iron under two names: matched among the rows already in hand, no second query
  const seen = new Map<string, string[]>()
  for (const r of rows) {
    if (r.revokedAt) continue
    for (const mark of [r.chassisUuid, r.chassisSerial]) {
      if (!mark) continue
      seen.set(mark, [...(seen.get(mark) ?? []), r.hostname])
    }
  }
  const twinOf = (r: typeof rows[number]): string | null => {
    if (r.revokedAt) return null
    for (const mark of [r.chassisUuid, r.chassisSerial]) {
      if (!mark) continue
      const other = (seen.get(mark) ?? []).find((h) => h !== r.hostname)
      if (other) return other
    }
    return null
  }

  return rows.map((r) => ({
    ...r,
    device: r.deviceId !== null ? byId.get(r.deviceId) ?? null : null,
    twin: twinOf(r),
    // a collected host runs no agent of its own, and a revoked one is not coming back
    behind: !r.revokedAt && !r.collectorId && isBehind(r, hub),
    // CMD can ask this one to update itself, and what became of the asking
    listens: listens(r), update: updateState(r),
  }))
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
  /** a CT or a VM: the machine it runs on (another agent's id or "platform"); null — found by itself or unknown */
  runsOnId?: string | null
}): Promise<boolean> {
  const data: { name?: string | null; site?: string | null; siteRefId?: number | null; runsOnId?: string | null } = {}
  if (patch.name !== undefined) data.name = patch.name?.trim() || null
  if (patch.site !== undefined) data.site = patch.site?.trim() || null
  if (patch.siteId !== undefined) data.siteRefId = patch.siteId
  if (patch.runsOnId !== undefined) data.runsOnId = patch.runsOnId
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
    select: { id: true, label: true, site: true, siteId: true, siteRef: { select: { name: true } }, collector: true, power: true, maxUses: true, uses: true, expiresAt: true, createdBy: true, createdAt: true, revokedAt: true },
  })
}

/** Takes the client address from the proxy header; the handler never trusts it for a decision. */
export const callerIp = (headers: Headers): string | undefined =>
  headers.get('x-forwarded-for')?.split(',')[0]?.trim() || undefined

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(v)))
