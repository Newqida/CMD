// The containers and VMs of every server that reports through an agent or is read by a collector: the lower half of
// /infrastructure. Each server is asked on its own and given a few seconds, so one that is off costs its own row and
// not the page. Read-only here: starting and stopping is done on the server's page, where it is asked for by name.

import { prisma } from '@/lib/prisma'
import { listGuests } from '@/lib/proxmox'
import { remoteTarget } from '@/lib/pveRemote'

export interface FleetGuest {
  vmid: number; name: string; type: 'lxc' | 'qemu'; status: string
  cpu: number | null; mem: number | null; maxmem: number | null; uptime: number | null
  vlan: number | null; ip: string | null
}
export interface FleetHost { id: string; name: string; place: string; ok: boolean; guests: FleetGuest[] }

const WAIT_MS = 6000

const late = <T>(p: Promise<T>): Promise<T> => {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error('timeout')), WAIT_MS) })]).finally(() => clearTimeout(timer))
}

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** VLAN tag and fixed address out of a guest's configuration ("name=eth0,bridge=vmbr0,tag=20,ip=10.0.0.5/24"). */
export function netOf(config: unknown): { vlan: number | null; ip: string | null } {
  const c = (config && typeof config === 'object' ? config : {}) as Record<string, unknown>
  const net = typeof c.net0 === 'string' ? c.net0 : '', init = typeof c.ipconfig0 === 'string' ? c.ipconfig0 : ''
  const tag = /(?:^|,)tag=(\d+)/.exec(net)?.[1]
  const ip = /(?:^|,)ip=(\d+\.\d+\.\d+\.\d+)/.exec(net)?.[1] ?? /(?:^|,)ip=(\d+\.\d+\.\d+\.\d+)/.exec(init)?.[1]
  return { vlan: tag ? Number(tag) : null, ip: ip ?? null }
}

export async function fleetGuests(visibleSite: (siteId: number | null) => boolean): Promise<FleetHost[]> {
  const agents = await prisma.agent.findMany({
    where: { revokedAt: null, OR: [{ platform: { enabled: true } }, { readFrom: { some: { kind: 'proxmox', node: { not: null } } } }] },
    select: { id: true, hostname: true, name: true, site: true, siteRefId: true },
  })
  const hosts = await Promise.all(agents.filter((a) => visibleSite(a.siteRefId)).map(async (a): Promise<FleetHost> => {
    const about = { id: a.id, name: a.name?.trim() || a.hostname, place: a.site?.trim() ?? '' }
    try {
      const remote = await remoteTarget(a.id)
      if (!remote.ok) return { ...about, ok: false, guests: [] }
      const list = await late(listGuests(remote.target))
      const guests = await Promise.all(list.map(async (g): Promise<FleetGuest> => {
        // the configurations a collector has read are at hand; asking a live Proxmox for each would be a call per guest
        const net = remote.collector
          ? netOf((await remote.target.http.get(`/nodes/${remote.target.node}/${g.type}/${g.vmid}/config`).catch(() => null))?.data?.data)
          : { vlan: null, ip: null }
        const on = g.status === 'running'
        return { vmid: g.vmid, name: g.name, type: g.type, status: g.status, cpu: on ? n(g.cpu) : null, mem: on ? n(g.mem) : null, maxmem: n(g.maxmem), uptime: on ? n(g.uptime) : null, ...net }
      }))
      return { ...about, ok: true, guests: guests.sort((x, y) => Number(y.status === 'running') - Number(x.status === 'running') || x.vmid - y.vmid) }
    } catch {
      return { ...about, ok: false, guests: [] }
    }
  }))
  return hosts.sort((x, y) => x.place.localeCompare(y.place) || x.name.localeCompare(y.name))
}
