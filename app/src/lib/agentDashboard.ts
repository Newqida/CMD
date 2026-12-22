// One agent's dashboard, in the shapes of the installation's own (/platform). Every entry here has the key
// and the form a card on /platform reads from the live store, so the same cards draw it unchanged
// (components/dashboard/AggOverride.tsx).
//
// Two sources, as on /platform: the metrics the agent pushes (told apart by cmd_host) for the load, the
// threads, the network and the day's history; the agent's own Proxmox, through the tunnel, for the node,
// the guests and the task log. Either can be missing, and then that entry says so instead of the page.
//
// A server that is not a Proxmox host — or one whose Proxmox is not connected — gets the same page from its
// metrics alone: the node card is filled from the exporter (CPU, kernel, load, memory, uptime), the guests and
// the task log are simply not there. Same cards, same principle, whatever runs on the machine.

import { fansOf } from '@/lib/fanControl'
import type { AggEntry } from '@/lib/agg'
import { getNodeStatus, listGuests, listTasks } from '@/lib/proxmox'
import { collectCpuCores } from '@/lib/collect/collectors/fast'
import { collectKpi, collectNetIo } from '@/lib/collect/collectors/normal'
import { remoteTarget, type RemoteState } from '@/lib/pveRemote'
import { query } from '@/lib/collect/prom'
import { familyFor, safeHost, serverQueries } from '@/lib/serverMetrics'
import type { HostStatus } from '@/lib/proxmox'
import { collectPoolIo } from '@/lib/collect/collectors/normal'
import { thermalOf } from '@/lib/collect/collectors/sensors'
import { hostTempsOf } from '@/lib/collect/collectors/slow'
import { collectSmart } from '@/lib/collect/collectors/monitoring'
import { guestLoadFromMetrics, guestLoadFromPve } from '@/lib/guestLoad'
import { agentPower, agentStorage, controllerOf, hostSel, placedSmart } from '@/lib/agentIron'

const NOISY_TASKS = new Set(['vncshell', 'vncproxy', 'termproxy', 'spiceproxy', 'spiceshell'])
/** what a physical card is called; bridges, veths and tunnels would count every byte twice */
const PHYSICAL = 'device=~"(en|eth|nic|wl).*"'

export interface AgentDashboard {
  /** whether the Proxmox side can be read, and why not */
  platform: Exclude<RemoteState, { ok: true }> | { ok: true; address: string; node: string; collector?: string }
  entries: Record<string, AggEntry>
}

async function entry<T>(run: () => Promise<T>): Promise<AggEntry> {
  const ts = new Date().toISOString()
  try {
    return { ts, stale: false, data: await run() }
  } catch (e) {
    const error = (e instanceof Error ? e.message : String(e)).slice(0, 200)
    return { ts, stale: false, data: { error } }
  }
}

const missing = (why: string): AggEntry => ({ ts: new Date().toISOString(), stale: false, data: { error: why } })

async function num(promql: string | null): Promise<number | null> {
  if (!promql) return null
  const v = Number((await query(promql))[0]?.value[1])
  return Number.isFinite(v) ? v : null
}

/**
 * The node card of a machine whose hypervisor CMD does not read: the same figures, from its exporter. What the
 * exporter does not have stays empty (a Windows box has no load average, node_exporter knows the CPU model only
 * with its cpu.info collector), and no figure is made up. Null when the exporter has said nothing at all.
 */
export async function hostStatusFromMetrics(hostname: string, os: string | null): Promise<HostStatus | null> {
  const family = familyFor(os)
  const q = serverQueries(hostname, family)
  const h = safeHost(hostname)
  const sel = `{cmd_host="${h}"}`
  const linux = family === 'node'
  const [memUsed, memTotal, uptime, threads, l1, l5, l15, swapTotal, swapFree, rootSize, rootAvail, mhz, uname, cpuInfo] = await Promise.all([
    num(q.memUsed), num(q.memTotal), num(q.uptime), num(q.threads),
    num(q.load1), num(linux ? `node_load5${sel}` : null), num(linux ? `node_load15${sel}` : null),
    num(linux ? `node_memory_SwapTotal_bytes${sel}` : null), num(linux ? `node_memory_SwapFree_bytes${sel}` : null),
    num(linux ? `node_filesystem_size_bytes{cmd_host="${h}",mountpoint="/"}` : `windows_logical_disk_size_bytes{cmd_host="${h}",volume="C:"}`),
    num(linux ? `node_filesystem_avail_bytes{cmd_host="${h}",mountpoint="/"}` : `windows_logical_disk_free_bytes{cmd_host="${h}",volume="C:"}`),
    num(linux ? `avg(node_cpu_scaling_frequency_hertz${sel}) / 1e6` : null),
    linux ? query(`node_uname_info${sel}`) : Promise.resolve([]),
    linux ? query(`node_cpu_info${sel}`) : Promise.resolve([]),
  ])
  if (memTotal === null && uptime === null && threads === null) return null
  const sockets = new Set(cpuInfo.map((r) => r.metric.package)).size
  const cores = new Set(cpuInfo.map((r) => `${r.metric.package}:${r.metric.core}`)).size
  return {
    cpu: {
      model: (cpuInfo[0]?.metric.model_name ?? '').replace(/\s+/g, ' ').trim(),
      sockets,
      coresPerSocket: sockets ? Math.round(cores / sockets) : 0,
      threads: threads ?? 0,
      mhz: mhz === null ? 0 : Math.round(mhz),
    },
    memory: { used: memUsed ?? 0, total: memTotal ?? 0, free: Math.max(0, (memTotal ?? 0) - (memUsed ?? 0)) },
    swap: { used: Math.max(0, (swapTotal ?? 0) - (swapFree ?? 0)), total: swapTotal ?? 0, free: swapFree ?? 0 },
    rootfs: { used: Math.max(0, (rootSize ?? 0) - (rootAvail ?? 0)), total: rootSize ?? 0, avail: rootAvail ?? 0 },
    kernel: uname[0]?.metric.release ?? '',
    pveVersion: '',
    bootMode: 'unknown',
    uptime: uptime ?? 0,
    loadavg: [l1 ?? 0, l5 ?? 0, l15 ?? 0],
  }
}

export async function agentDashboard(agentId: string, hostname: string, os: string | null = null, mayControl = false): Promise<AgentDashboard> {
  const sel = hostSel(hostname)
  const host = safeHost(hostname)
  // the cards of the "Server" section read a list of servers; this page has one
  const own = async <T,>(read: Promise<T>) => ({ servers: { [agentId]: await read } })
  const remote = await remoteTarget(agentId)

  const metrics = Promise.all([
    entry(() => collectCpuCores(sel, 'now')),
    entry(() => collectNetIo(`${sel},${PHYSICAL}`, sel, 'now')),
    entry(() => collectKpi(sel, 'now')),
  ])
  const guests = remote.ok ? listGuests(remote.target) : Promise.resolve([])
  guests.catch(() => {})   // said by the entry that waits for it
  const pve = remote.ok
    ? Promise.all([
        entry(() => getNodeStatus(remote.target)),
        entry(() => guests),
        entry(async () => (await listTasks(60, remote.target)).filter((t) => !NOISY_TASKS.has(t.type)).slice(0, 25)),
        entry(async () => (remote.collector ? guestLoadFromMetrics(sel) : guestLoadFromPve(agentId, await guests, remote.target))),
      ])
    // no Proxmox to read: the node from the exporter, and no guests or tasks — there are none to show
    : Promise.all([
        entry(() => hostStatusFromMetrics(hostname, os)),
        Promise.resolve(missing(remote.reason)),
        Promise.resolve(missing(remote.reason)),
        Promise.resolve(missing(remote.reason)),
      ])

  // the iron and the storage. An exporter nobody installed there leaves an error entry, and the page then does not
  // draw that block at all (AgentPlatformView) — an empty card would read as a broken one
  const layout = agentStorage({ id: agentId, hostname })
  const iron = Promise.all([
    entry(() => own(thermalOf(sel).then((t) => { if (t.error) throw new Error(t.error); return t }))),
    entry(() => own(hostTempsOf('cmd_host', host).then((temps) => { if (!temps.length) throw new Error('no hwmon'); return { temps, error: null } }))),
    entry(() => own(agentPower(agentId, hostname))),
    entry(async () => { const l = await layout; if (!l) throw new Error('no storage data'); return l }),
    entry(() => collectPoolIo(sel, 'now')),
    // the disks have their figures without the roles too, when the layout cannot be read
    entry(async () => {
      const l = await layout.catch(() => null)
      const smart = await collectSmart({ host, layout: l })
      const disks = await placedSmart(agentId, hostname, smart.disks, l)
      return { ...smart, disks, ...(disks.some((d) => d.hidden) ? { controller: await controllerOf(agentId, hostname) } : {}) }
    }),
  ])

  // set through the server's controller by the collector of its site; only for one who may act on this server
  const fans = mayControl ? await fansOf(agentId).catch(() => null) : null
  const [[cores, net, kpi], [status, guestList, tasks, guestLoad], [thermal, hostTemps, power, storage, poolIo, smart]] = await Promise.all([metrics, pve, iron])
  return {
    platform: remote.ok ? { ok: true, address: remote.address, node: remote.target.node, ...(remote.collector ? { collector: remote.collector } : {}) } : remote,
    entries: {
      'fast.cpuCores': cores,
      'normal.netIo': net,
      'normal.kpi': kpi,
      'normal.hostStatus': status,
      'normal.guests': guestList,
      'slow.guestRrd': guestLoad,
      'normal.tasks': tasks,
      'normal.servers': { ts: new Date().toISOString(), stale: false, data: [{ device: agentId, title: hostname, isHost: false, fanControl: false, ...(fans ? { fans } : {}) }] },
      'ipmi.thermal': thermal,
      'slow.hostTemps': hostTemps,
      'slow.power': power,
      'normal.storageLayout': storage,
      'normal.poolIo': poolIo,
      'normal.smart': smart,
    },
  }
}
