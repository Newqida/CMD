import { prisma } from '@/lib/prisma'
import { readSnapshots } from '@/lib/registry/snapshot'
import { readSource } from '@/lib/sourceStore'
import { getGuestConfig, hasCredentials, listGuests, type PveTarget } from '@/lib/proxmox'
import { remoteTarget } from '@/lib/pveRemote'

// Which machine a container or a VM runs on. An agent inside a CT or a VM (the hub itself, a collector, any server
// that happens to be virtual) is not iron of its own: the dashboard shows it inside its host.
//
// Found, in this order:
//   1. what an admin chose on the server's page ("runs on") — the one way for VMware, Hyper-V, plain KVM…;
//   2. the MAC of one of its cards among the guests of a Proxmox CMD reads: a host read by a collector (its stored
//      configs), a host whose agent connected its Proxmox (through the tunnel), or this installation's own
//      Proxmox (.env), which is the "platform" card of the map.

export const PLATFORM = 'platform'

/** the addresses of a guest's network cards ("name=eth0,…,hwaddr=…" and "virtio=…,bridge=…") */
export const macsOf = (config: Record<string, unknown>): string[] =>
  Object.entries(config).flatMap(([k, v]) => (/^net\d+$/.test(k) && typeof v === 'string' ? v.match(/([0-9a-f]{2}:){5}[0-9a-f]{2}/gi) ?? [] : [])).map((m) => m.toLowerCase())

export interface GuestHost {
  /** the agent of the host, or PLATFORM for the machine CMD runs on */
  id: string
  vmid: number | null
  how: 'manual' | 'mac'
}

const CACHE_MS = 5 * 60_000
let cache: { at: number; value: Promise<Map<string, { hostId: string; vmid: number }>> } | null = null

type Cfg = Record<string, unknown>

async function guestsOf(target: PveTarget | undefined): Promise<{ vmid: number; cfg: Cfg | null }[]> {
  const list = await listGuests(target)
  return Promise.all(list.slice(0, 200).map(async (g) => ({
    vmid: g.vmid, cfg: await getGuestConfig(g.type as 'lxc' | 'qemu', g.vmid, target).catch(() => null),
  })))
}

/** MAC → the host whose guest has that card. Read at most every few minutes: guests do not move often. */
async function guestMacs(): Promise<Map<string, { hostId: string; vmid: number }>> {
  const out = new Map<string, { hostId: string; vmid: number }>()
  const put = (hostId: string, vmid: number, cfg: Cfg | null) => { for (const mac of macsOf(cfg ?? {})) if (!out.has(mac)) out.set(mac, { hostId, vmid }) }

  const [sources, platforms] = await Promise.all([
    prisma.source.findMany({ where: { kind: 'proxmox', hostId: { not: null } }, select: { id: true, hostId: true } }),
    prisma.agent.findMany({ where: { revokedAt: null, platform: { enabled: true } }, select: { id: true } }),
  ])
  // what the collectors read: their stored answers, no question over the network
  for (const s of sources) {
    for (const [ask, r] of Object.entries((await readSource(s.id))?.readings ?? {})) {
      const vmid = /\/(?:lxc|qemu)\/(\d+)\/config/.exec(ask)?.[1]
      if (vmid && r.data && typeof r.data === 'object') put(s.hostId as string, Number(vmid), r.data as Cfg)
    }
  }
  await Promise.all(platforms.map(async (a) => {
    const remote = await remoteTarget(a.id).catch(() => null)
    if (!remote?.ok || remote.collector) return
    for (const g of await guestsOf(remote.target).catch(() => [])) put(a.id, g.vmid, g.cfg)
  }))
  if (hasCredentials()) for (const g of await guestsOf(undefined).catch(() => [])) put(PLATFORM, g.vmid, g.cfg)
  return out
}

function cachedMacs(): Promise<Map<string, { hostId: string; vmid: number }>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.value
  const value = guestMacs()
  cache = { at: Date.now(), value }
  value.catch(() => { if (cache?.value === value) cache = null })
  return value
}

/** agent id → its host, for every agent that is a CT or a VM and whose host is known. */
export async function guestHosts(agents: { id: string; hostname: string; runsOnId: string | null }[]): Promise<Map<string, GuestHost>> {
  const out = new Map<string, GuestHost>()
  const ids = new Set(agents.map((a) => a.id))
  for (const a of agents) if (a.runsOnId && a.runsOnId !== a.id && (ids.has(a.runsOnId) || a.runsOnId === PLATFORM)) out.set(a.id, { id: a.runsOnId, vmid: null, how: 'manual' })

  const snaps = await readSnapshots()
  const virtual = new Map(snaps.filter((s) => s.host.virt).map((s) => [s.host.hostname, s]))
  const wanted = agents.filter((a) => !out.has(a.id) && virtual.has(a.hostname))
  if (!wanted.length) return out
  const macs = await cachedMacs().catch(() => new Map<string, { hostId: string; vmid: number }>())
  for (const a of wanted) {
    const hit = virtual.get(a.hostname)!.interfaces.map((i) => macs.get(i.mac.toLowerCase())).find((x) => x && x.hostId !== a.id)
    if (hit) out.set(a.id, { id: hit.hostId, vmid: hit.vmid, how: 'mac' })
  }
  return out
}
