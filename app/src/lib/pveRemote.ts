// The Proxmox of a server that reports through an agent, reached through the tunnel.
//
// The application has no interface in the tunnel — that lives in the vpn container, and so it should. The vpn
// container maps one port per tunnel address to that address's 8006 and to nothing else (vpn/entrypoint.sh,
// pve_path): 10.77.0.N is dialled as vpn:<CMD_VPN_PVE_BASE + N>. The node's certificate is checked against
// the CA its own agent handed over, so the host name in the URL does not matter and a stranger's certificate
// is still refused.
//
// The same read functions as the installation's own Proxmox (lib/proxmox.ts) take this target, so an agent's
// dashboard is built from exactly the same shapes as /platform.

import https from 'node:https'
import axios from 'axios'
import { prisma } from '@/lib/prisma'
import { seal, open } from '@/lib/secretBox'
import { instrument, type PveTarget } from '@/lib/proxmox'
import { readSource, storedTarget } from '@/lib/sourceStore'

const VPN_HOST = process.env.CMD_VPN_HOST || 'vpn'
const PVE_BASE = Number(process.env.CMD_VPN_PVE_BASE || 28000)

export interface PlatformInput { node: string; tokenId: string; secret: string; ca: string }

const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/
const TOKEN_ID_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/
const SECRET_RE = /^[A-Za-z0-9-]{8,128}$/

/** What the agent sent, checked before anything is stored. Null when it is not a usable connection. */
export function validPlatform(v: unknown): PlatformInput | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const node = typeof o.node === 'string' ? o.node.trim() : ''
  const tokenId = typeof o.tokenId === 'string' ? o.tokenId.trim() : ''
  const secret = typeof o.secret === 'string' ? o.secret.trim() : ''
  const ca = typeof o.ca === 'string' ? o.ca.trim() : ''
  if (!NODE_RE.test(node) || !TOKEN_ID_RE.test(tokenId) || !SECRET_RE.test(secret)) return null
  if (!ca.startsWith('-----BEGIN CERTIFICATE-----') || ca.length > 16_000) return null
  return { node, tokenId, secret, ca }
}

export async function savePlatform(agentId: string, p: PlatformInput): Promise<void> {
  const row = { node: p.node, tokenId: p.tokenId, secret: seal(p.secret), ca: p.ca, enabled: true }
  await prisma.agentPlatform.upsert({ where: { agentId }, update: row, create: { agentId, ...row } })
}

/** The last number of a tunnel address, which picks the port on the vpn container. */
export function tunnelPort(address: string, base = PVE_BASE): number | null {
  const m = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.(\d{1,3})$/.exec(address.trim())
  if (!m) return null
  const n = Number(m[1])
  return n >= 2 && n <= 254 ? base + n : null
}

export type RemoteState =
  /** collector — read by the site's collector (lib/sources.ts): what it last said, and nothing can be started or stopped */
  | { ok: true; target: PveTarget; address: string; collector?: string }
  | { ok: false; reason: 'no-platform' | 'no-tunnel' | 'disabled' | 'broken' }

/** How to reach an agent's Proxmox, or why it cannot be reached. */
export async function remoteTarget(agentId: string): Promise<RemoteState> {
  const row = await prisma.agent.findUnique({
    where: { id: agentId },
    select: {
      platform: true, vpnPeer: { select: { address: true } },
      readFrom: { where: { kind: 'proxmox', node: { not: null } }, orderBy: { lastOkAt: { sort: 'desc', nulls: 'last' } }, take: 1,
        select: { id: true, node: true, address: true, collector: { select: { hostname: true, name: true } } } },
    },
  })
  const src = row?.readFrom[0]
  if (!row?.platform && src?.node) {
    const stored = await readSource(src.id)
    if (stored) return { ok: true, target: storedTarget(src.node, stored), address: src.address, collector: src.collector.name?.trim() || src.collector.hostname }
  }
  if (!row?.platform) return { ok: false, reason: 'no-platform' }
  if (!row.platform.enabled) return { ok: false, reason: 'disabled' }
  const port = row.vpnPeer ? tunnelPort(row.vpnPeer.address) : null
  if (!port || !row.vpnPeer) return { ok: false, reason: 'no-tunnel' }
  const secret = open(row.platform.secret)
  if (!secret) return { ok: false, reason: 'broken' }

  const http = instrument(axios.create({
    baseURL: `https://${VPN_HOST}:${port}/api2/json`,
    timeout: 8000,
    // trusted through the node's own CA; the name is the vpn container's, never the node's, so it is not compared
    httpsAgent: new https.Agent({ ca: row.platform.ca, checkServerIdentity: () => undefined }),
    headers: { Authorization: `PVEAPIToken=${row.platform.tokenId}=${secret}` },
  }))
  return { ok: true, target: { http, node: row.platform.node }, address: row.vpnPeer.address }
}

export type GuestAction = 'start' | 'shutdown' | 'reboot' | 'stop'
export const GUEST_ACTIONS: GuestAction[] = ['start', 'shutdown', 'reboot', 'stop']

/** Start, shut down, reboot or hard-stop one guest of an agent's Proxmox. The answer is Proxmox's task id. */
export async function remoteGuestAction(
  t: PveTarget, vmid: number, type: 'lxc' | 'qemu', action: GuestAction,
): Promise<{ ok: true; upid: string } | { ok: false; error: string }> {
  try {
    const res = await t.http.post(`/nodes/${t.node}/${type}/${vmid}/status/${action}`)
    return { ok: true, upid: String(res.data?.data ?? '') }
  } catch (e: unknown) {
    const err = e as { response?: { status?: number; data?: { errors?: unknown; message?: string } }; message?: string }
    const detail = err?.response?.data?.errors ?? err?.response?.data?.message ?? err?.message ?? 'unknown error'
    return { ok: false, error: (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 300) }
  }
}
