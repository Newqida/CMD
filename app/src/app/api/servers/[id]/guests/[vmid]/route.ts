import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { listGuests, getGuestConfig, getGuestRrd } from '@/lib/proxmox'
import type { GuestDetail } from '@/app/api/infrastructure/guest/[vmid]/route'
import { remoteTarget, remoteGuestAction, GUEST_ACTIONS, type GuestAction } from '@/lib/pveRemote'
import { logger } from '@/lib/logger'
import { resolveEndpoint, type Endpoint } from '@/lib/collect/collectors/flows'
import { flowsOf, guestIps } from '@/lib/guestFlows'
import type { PveTarget, ProxmoxGuest } from '@/lib/proxmox'

// GET /api/servers/<id>/guests/<vmid> — one guest of an agent's Proxmox, in the shape /infrastructure/<vmid>
// shows (viewer who may see the site): live state, config, and 24 h of CPU, memory and network from Proxmox's
// own history, since no exporter scrapes that Proxmox. Its connections are what a flow-exporter of its site counted
// (brought by the collector's exporter source), named after this server's guests. Backups and alerts of this
// installation are not that server's, so they stay empty.
// POST /api/servers/<id>/guests/<vmid> { action } — start, shut down, reboot or stop a guest of an agent's
// Proxmox, through the tunnel. Admin with control of that site only; every attempt is in the audit log with
// the server's name, so it cannot be mistaken for an action on this installation's own Proxmox.
export const dynamic = 'force-dynamic'

const PEER_GUESTS = 60

/** The other guests of the same server by their addresses, so a connection says "newqida-gw" and not an IP. */
async function peersOf(serverId: string, target: PveTarget, guests: ProxmoxGuest[]): Promise<Map<string, Endpoint>> {
  const map = new Map<string, Endpoint>()
  const cfgs = await Promise.all(guests.slice(0, PEER_GUESTS).map((x) => getGuestConfig(x.type as 'lxc' | 'qemu', x.vmid, target).catch(() => null)))
  guests.slice(0, PEER_GUESTS).forEach((x, i) => {
    for (const ip of guestIps(cfgs[i])) {
      map.set(ip, { id: ip, kind: 'guest', name: x.name ?? String(x.vmid), vmid: x.vmid, vlan: null, href: `/servers/${encodeURIComponent(serverId)}/guests/${x.vmid}` })
    }
  })
  return map
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string; vmid: string }> }) {
  { const { error } = await requireRole('admin'); if (error) return error }
  const { id, vmid: raw } = await params
  const gate = await agentGate(id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  if (!gate.mayControl) return NextResponse.json({ error: 'you may look at this server but not act on it' }, { status: 403 })

  const vmid = Number(raw)
  if (!Number.isInteger(vmid) || vmid < 100) return NextResponse.json({ error: 'invalid vmid' }, { status: 400 })
  const body = await req.json().catch(() => null) as { action?: string } | null
  const action = body?.action as GuestAction | undefined
  if (!action || !GUEST_ACTIONS.includes(action)) {
    return NextResponse.json({ error: `action must be one of ${GUEST_ACTIONS.join(', ')}` }, { status: 400 })
  }

  const remote = await remoteTarget(gate.agent.id)
  if (!remote.ok) return NextResponse.json({ error: `this server's Proxmox is not connected (${remote.reason})` }, { status: 409 })

  if (remote.collector) return NextResponse.json({ error: 'this host is only read, by the collector of its site' }, { status: 409 })

  // fresh from Proxmox: the current state decides what makes sense
  const guest = (await listGuests(remote.target).catch(() => [])).find((g) => g.vmid === vmid)
  if (!guest) return NextResponse.json({ error: `VMID ${vmid} is not on this server` }, { status: 404 })
  if (action === 'start' && guest.status === 'running') return NextResponse.json({ error: 'already running' }, { status: 409 })
  if (action !== 'start' && guest.status !== 'running') return NextResponse.json({ error: 'not running' }, { status: 409 })

  const audit = { audit: 'agent-guest-power', user: gate.user, server: gate.agent.hostname, vmid, type: guest.type, action }
  const result = await remoteGuestAction(remote.target, vmid, guest.type, action)
  if (!result.ok) {
    logger.warn({ ...audit, error: result.error }, 'guest action on an agent server failed')
    return NextResponse.json({ error: result.error }, { status: 502 })
  }
  logger.warn({ ...audit, upid: result.upid }, 'guest action on an agent server')
  return NextResponse.json({ ok: true, upid: result.upid })
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; vmid: string }> }) {
  { const { error } = await requireRole('viewer'); if (error) return error }
  const { id, vmid: raw } = await params
  const gate = await agentGate(id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  const vmid = Number(raw)
  if (!Number.isInteger(vmid) || vmid < 100) return NextResponse.json({ error: 'invalid vmid' }, { status: 400 })
  const remote = await remoteTarget(gate.agent.id)
  if (!remote.ok) return NextResponse.json({ error: `this server's Proxmox is not connected (${remote.reason})` }, { status: 409 })

  const all = await listGuests(remote.target).catch(() => [])
  const g = all.find((x) => x.vmid === vmid)
  if (!g) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const type = g.type as 'lxc' | 'qemu'
  const peers = await peersOf(id, remote.target, all)
  const [cfg, rrd] = await Promise.all([
    getGuestConfig(type, vmid, remote.target).catch(() => null),
    getGuestRrd(type, vmid, 'day', remote.target).catch(() => []),
  ])
  const ips = guestIps(cfg)
  const flows = await flowsOf(ips, (ip) => peers.get(ip) ?? resolveEndpoint(ip))
  const c = cfg ?? {}
  const n = (v: unknown): number | null => (v === undefined || v === null || v === '' ? null : Number(v))
  const f = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const detail: GuestDetail = {
    vmid, name: g.name ?? String(vmid), type, status: g.status ?? 'unknown',
    ip: ips[0] ?? null, vlan: null, domain: null,
    live: { cpu: g.cpu ?? null, cpus: g.cpus ?? null, mem: g.mem ?? null, maxmem: g.maxmem ?? null, disk: g.disk ?? null, maxdisk: g.maxdisk ?? null, uptime: g.uptime ?? null },
    config: {
      cores: n(c.cores), memoryMb: n(c.memory), swapMb: n(c.swap),
      rootfs: (c.rootfs as string) ?? (c.scsi0 as string) ?? (c.virtio0 as string) ?? null,
      net0: (c.net0 as string) ?? null,
      onboot: c.onboot === undefined ? false : Number(c.onboot) === 1,
      ostype: (c.ostype as string) ?? null,
      tags: typeof c.tags === 'string' ? c.tags.split(/[;,]/).filter(Boolean) : [],
      unprivileged: c.unprivileged === undefined ? null : Number(c.unprivileged) === 1,
      features: (c.features as string) ?? null,
      description: typeof c.description === 'string' ? c.description.trim() || null : null,
    },
    // rrd memory is bytes; the page charts it as a share of the guest's memory
    history: rrd.map((p) => ({ ts: p.ts, cpu: f(p.cpu), mem: g.maxmem ? p.mem / g.maxmem : null, rx: f(p.netin), tx: f(p.netout) })),
    outbound: flows.outbound, inbound: flows.inbound, flowsNote: !ips.length ? 'no-ip' : flows.any ? 'ok' : 'no-data',
    backup: null, backupCount: 0, alerts: [], probe: null,
  }
  return NextResponse.json(detail, { headers: { 'Cache-Control': 'no-store' } })
}
