// A site's own Proxmox, read through that site's connection.
//
// Deliberately NOT the client in lib/proxmox.ts. That one is built once per process from .env, it is the
// path the installation's own dashboard, its power buttons and fourteen call sites depend on, and rebuilding
// it per site would risk the one platform that is already working for the sake of the ones that are not.
// This is a second, smaller road: read-only, one site at a time, and it exists only while a site has a
// proxmox connection.
//
// Read-only on purpose. Starting and stopping a machine at another site means a token with power there, a
// confirmation that names the site, and an audit trail that cannot be confused with the local one — that is
// its own piece of work, and doing half of it would be worse than not starting.

import axios, { type AxiosInstance } from 'axios'
import { pveAgent } from '@/lib/pveTls'
import { instrument } from '@/lib/proxmox'
import { listConnections, connectionById } from '@/lib/connections'
import { logger } from '@/lib/logger'

const TIMEOUT_MS = 8000
const CACHE_MS = 20_000

export interface SiteGuest {
  vmid: number
  name: string
  type: 'qemu' | 'lxc'
  status: 'running' | 'stopped'
  node: string
  cpu: number | null
  mem: number | null
  maxmem: number | null
  uptime: number | null
}

export interface SitePlatform {
  /** the address, so a person can see which Proxmox this is; never the token */
  url: string
  nodes: string[]
  guests: SiteGuest[]
  /** what went wrong, when nothing could be read */
  error: string | null
}

interface Cached { at: number; value: SitePlatform }
const cache = new Map<number, Cached>()

async function clientFor(siteId: number): Promise<{ http: AxiosInstance; url: string } | null> {
  const rows = await listConnections(siteId)
  const row = rows.find((c) => c.kind === 'proxmox' && c.enabled)
  if (!row) return null
  const full = await connectionById(row.id)
  if (!full) return null
  const tokenId = typeof full.secrets.username === 'string' ? full.secrets.username : (full.options?.tokenId as string | undefined) ?? ''
  const secret = typeof full.secrets.token === 'string' ? full.secrets.token : (typeof full.secrets.password === 'string' ? full.secrets.password : '')
  if (!tokenId || !secret) return null

  const base = full.url.replace(/\/+$/, '')
  const http = instrument(axios.create({
    baseURL: base.endsWith('/api2/json') ? base : `${base}/api2/json`,
    timeout: TIMEOUT_MS,
    httpsAgent: pveAgent(),
    headers: { Authorization: `PVEAPIToken=${tokenId}=${secret}` },
  }))
  return { http, url: full.url }
}

interface ClusterResource {
  type?: string
  vmid?: number
  name?: string
  status?: string
  node?: string
  cpu?: number
  mem?: number
  maxmem?: number
  uptime?: number
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The machines of a site's own Proxmox. One call — /cluster/resources — because a site's platform may be a
 * cluster of several nodes, and asking node by node would mean knowing the nodes first.
 *
 * A failure is data, not an exception: a site whose platform is unreachable still has a page, and the page
 * says what happened instead of showing nothing.
 */
export async function sitePlatform(siteId: number): Promise<SitePlatform | null> {
  const hit = cache.get(siteId)
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value

  const client = await clientFor(siteId)
  if (!client) {
    cache.delete(siteId)
    return null
  }

  let value: SitePlatform
  try {
    const res = await client.http.get('/cluster/resources', { params: { type: 'vm' } })
    const rows = (res.data?.data ?? []) as ClusterResource[]
    const guests: SiteGuest[] = rows
      .filter((r) => r.type === 'qemu' || r.type === 'lxc')
      .map((r): SiteGuest => ({
        vmid: r.vmid ?? 0,
        name: (r.name ?? '').slice(0, 64),
        type: r.type === 'qemu' ? 'qemu' : 'lxc',
        status: r.status === 'running' ? 'running' : 'stopped',
        node: (r.node ?? '').slice(0, 64),
        cpu: num(r.cpu),
        mem: num(r.mem),
        maxmem: num(r.maxmem),
        uptime: num(r.uptime),
      }))
      .sort((a, b) => a.vmid - b.vmid)
    const nodes = [...new Set(guests.map((g) => g.node).filter(Boolean))].sort()
    value = { url: client.url, nodes, guests, error: null }
  } catch (e) {
    const message = (e as { message?: string }).message ?? 'unreachable'
    logger.warn({ site: siteId, error: message }, 'the site platform could not be read')
    // the message is about the connection, not about the token: nothing secret is in it
    value = { url: client.url, nodes: [], guests: [], error: message.slice(0, 200) }
  }

  cache.set(siteId, { at: Date.now(), value })
  return value
}
