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
  /** this server presents a client certificate as well as its token (platform/protocols.md) */
  mtls?: boolean
  /** when that certificate dies; the agent renews at 2/3 of the life by itself */
  certNotAfter?: string | null
  /** the registry device this server bound itself to by its chassis serial (lib/agentIdentity.ts) */
  device?: { slug: string; name: string } | null
  /** another server reporting the same iron: a person decides what that means */
  twin?: string | null
  /** the hub has a newer agent than this server runs (lib/agentBundle.ts) */
  behind?: boolean
  /** it hears a request to update made here (agent 0.7.0 and newer), and where such a request stands */
  listens?: boolean
  update?: 'none' | 'asked' | 'slow'
  /** this server's own address inside the private link, when the hub issued it one */
  vpnPeer?: { address: string } | null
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
  /** that collector may also switch its site's iron off and on */
  power?: boolean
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

/** A certificate closer than this to its end is worth saying out loud: renewal has had its chance. */
export const CERT_SOON_DAYS = 14

export type CertState = 'none' | 'tokenOnly' | 'ok' | 'soon' | 'expired'

/**
 * How this server proves who it is. A collected host proves nothing — it never calls — and an agent
 * without a certificate is not broken: that mode exists for networks whose proxy opens TLS. Both are
 * shown rather than hidden, so nobody has to wonder which one a server is in.
 */
export function certState(a: AgentRow): CertState {
  if (a.collectorId) return 'none'
  if (!a.mtls) return 'tokenOnly'
  if (!a.certNotAfter) return 'tokenOnly'
  const left = new Date(a.certNotAfter).getTime() - Date.now()
  if (left <= 0) return 'expired'
  return left < CERT_SOON_DAYS * 86400_000 ? 'soon' : 'ok'
}

/** A moment as the reader's own locale writes it; null means it never happened. */
export const when = (iso: string | null): string | null => (iso ? new Date(iso).toLocaleString() : null)

/**
 * The hub as a server dials it. That is where this browser is — except on the hub's own HTTPS, whose certificate a
 * server joining for the first time does not know: then it is the plain address the hub keeps for agents.
 */
export const dialledHub = (hubUrl: string, origin: string): string =>
  (origin.startsWith('https:') && hubUrl.startsWith('http:') ? hubUrl : origin)
