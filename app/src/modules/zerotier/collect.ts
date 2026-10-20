// The zerotier module — the network and its members from the ZeroTier Central API
// (https://docs.zerotier.com/api/central/legacy). Needs ZEROTIER_NETWORK_ID and an API token (ZEROTIER_API_TOKEN,
// my.zerotier.com → Account → API Access Tokens; the way you sign in there, Google or e-mail, does not matter).
// Without the token the VPN tab shows the members described in site.json → external.zerotier.
import type { ModuleCollector } from '../types'

const API = 'https://api.zerotier.com/api/v1'
// a member counts as online when it talked to the controller within this time
const ONLINE_MS = 5 * 60_000

export interface ZtMember {
  addr: string
  name: string
  description: string
  ips: string[]
  authorized: boolean
  online: boolean
  lastSeen: number | null
  version: string | null
  physicalIp: string | null
}
export interface ZtSnapshot {
  configured: boolean
  network: { id: string; name: string; subnets: string[]; private: boolean } | null
  members: ZtMember[]
  error: string | null
}

interface RawMember {
  nodeId?: string; name?: string; description?: string
  lastSeen?: number; lastOnline?: number; physicalAddress?: string | null
  clientVersion?: string
  config?: { authorized?: boolean; ipAssignments?: string[] }
}
interface RawNetwork { id?: string; config?: { name?: string; private?: boolean; routes?: { target?: string }[] } }

async function get<T>(path: string, token: string): Promise<T> {
  const r = await fetch(`${API}${path}`, { headers: { Authorization: `token ${token}` }, signal: AbortSignal.timeout(10_000), cache: 'no-store' })
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'token rejected' : `HTTP ${r.status}`)
  return r.json() as Promise<T>
}

export function toMember(m: RawMember, now: number): ZtMember {
  const seen = m.lastSeen || m.lastOnline || null
  const ver = m.clientVersion && m.clientVersion !== '-1.-1.-1' ? m.clientVersion.replace(/^v?/, 'v') : null
  return {
    addr: m.nodeId ?? '',
    name: m.name ?? '',
    description: m.description ?? '',
    ips: m.config?.ipAssignments ?? [],
    authorized: m.config?.authorized === true,
    online: seen !== null && now - seen < ONLINE_MS,
    lastSeen: seen,
    version: ver,
    physicalIp: m.physicalAddress ? m.physicalAddress.split('/')[0] : null,
  }
}

export const NODE_ID = /^[0-9a-f]{10}$/i

// Changes one member through ZeroTier Central: authorize/deauthorize, rename, or pre-authorize a new node id
// (a POST to an unknown id adds it). `remove` deletes the member; a device that is still joined shows up again
// unauthorized the next time it talks to the controller.
export async function changeMember(addr: string, change: { authorized?: boolean; name?: string } | 'remove'): Promise<void> {
  const id = process.env.ZEROTIER_NETWORK_ID ?? '', token = process.env.ZEROTIER_API_TOKEN ?? ''
  if (!id || !token) throw new Error('not configured')
  if (!NODE_ID.test(addr)) throw new Error('member address must be 10 hex digits')
  const body = change === 'remove' ? undefined : JSON.stringify({
    ...(change.name !== undefined ? { name: change.name } : {}),
    ...(change.authorized !== undefined ? { config: { authorized: change.authorized } } : {}),
  })
  const r = await fetch(`${API}/network/${id}/member/${addr.toLowerCase()}`, {
    method: change === 'remove' ? 'DELETE' : 'POST',
    headers: { Authorization: `token ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body, signal: AbortSignal.timeout(10_000), cache: 'no-store',
  })
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'token rejected' : `HTTP ${r.status}`)
}

export async function collectZerotier(): Promise<ZtSnapshot> {
  const id = process.env.ZEROTIER_NETWORK_ID ?? '', token = process.env.ZEROTIER_API_TOKEN ?? ''
  if (!id || !token) return { configured: false, network: null, members: [], error: null }
  if (!/^[0-9a-f]{16}$/i.test(id)) return { configured: true, network: null, members: [], error: 'ZEROTIER_NETWORK_ID must be 16 hex digits' }
  const [net, raw] = await Promise.all([get<RawNetwork>(`/network/${id}`, token), get<RawMember[]>(`/network/${id}/member`, token)])
  const now = Date.now()
  return {
    configured: true,
    network: {
      id,
      name: net.config?.name ?? '',
      subnets: (net.config?.routes ?? []).map(r => r.target ?? '').filter(Boolean),
      private: net.config?.private !== false,
    },
    members: raw.map(m => toMember(m, now)).sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name)),
    error: null,
  }
}

const collectors: ModuleCollector[] = [
  { name: 'zerotier', level: 'slow', storeKey: 'slow.zerotier', run: collectZerotier },
]
export default collectors
