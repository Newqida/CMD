// Shared by the two agent cards in Settings → Agents: the shapes the API returns and how a date is shown.

export interface AgentRow {
  id: string
  hostname: string
  /** what people call this server; empty — the hostname is the name */
  name: string | null
  version: string | null
  os: string | null
  site: string | null
  /** this agent may report other machines of its site */
  isCollector?: boolean
  /** set when something else reports this host instead of it reporting itself */
  collectorId?: string | null
  collector?: { hostname: string; name: string | null } | null
  deviceId: number | null
  enrolledAt: string
  lastSeenAt: string | null
  lastIp: string | null
  revokedAt: string | null
  revokedBy: string | null
}

export interface EnrolTokenRow {
  id: string
  label: string | null
  /** the location inside the site, as the invitation names it */
  site: string | null
  /** the site servers enrolled with this invitation belong to; null = the site CMD was installed for */
  siteId?: number | null
  siteRef?: { name: string } | null
  /** an invitation for a collector */
  collector?: boolean
  maxUses: number
  uses: number
  expiresAt: string
  createdBy: string | null
  createdAt: string
  revokedAt: string | null
}

/** The agent sends a snapshot every hour, so a longer silence than this is worth seeing. */
export const QUIET_HOURS = 3

export type AgentState = 'revoked' | 'quiet' | 'ok'

export function agentState(a: AgentRow): AgentState {
  if (a.revokedAt) return 'revoked'
  if (!a.lastSeenAt) return 'quiet'
  return Date.now() - new Date(a.lastSeenAt).getTime() > QUIET_HOURS * 3600_000 ? 'quiet' : 'ok'
}

export type TokenState = 'revoked' | 'expired' | 'usedUp' | 'live'

export function tokenState(t: EnrolTokenRow): TokenState {
  if (t.revokedAt) return 'revoked'
  if (new Date(t.expiresAt).getTime() < Date.now()) return 'expired'
  return t.uses >= t.maxUses ? 'usedUp' : 'live'
}

/** A moment as the reader's own locale writes it; null means it never happened. */
export const when = (iso: string | null): string | null => (iso ? new Date(iso).toLocaleString() : null)
