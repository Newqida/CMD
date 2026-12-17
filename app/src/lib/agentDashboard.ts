// One agent's dashboard, in the shapes of the installation's own (/platform). Every entry here has the key
// and the form a card on /platform reads from the live store, so the same cards draw it unchanged
// (components/dashboard/AggOverride.tsx).
//
// Two sources, as on /platform: the metrics the agent pushes (told apart by cmd_host) for the load, the
// threads, the network and the day's history; the agent's own Proxmox, through the tunnel, for the node,
// the guests and the task log. Either can be missing, and then that entry says so instead of the page.

import type { AggEntry } from '@/lib/agg'
import { getNodeStatus, listGuests, listTasks } from '@/lib/proxmox'
import { collectCpuCores } from '@/lib/collect/collectors/fast'
import { collectKpi, collectNetIo } from '@/lib/collect/collectors/normal'
import { remoteTarget, type RemoteState } from '@/lib/pveRemote'

const NOISY_TASKS = new Set(['vncshell', 'vncproxy', 'termproxy', 'spiceproxy', 'spiceshell'])
/** what a physical card is called; bridges, veths and tunnels would count every byte twice */
const PHYSICAL = 'device=~"(en|eth|nic|wl).*"'

export interface AgentDashboard {
  /** whether the Proxmox side can be read, and why not */
  platform: Exclude<RemoteState, { ok: true }> | { ok: true; address: string; node: string }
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

export async function agentDashboard(agentId: string, hostname: string): Promise<AgentDashboard> {
  const sel = `cmd_host="${hostname.replace(/["\\]/g, '')}"`
  const remote = await remoteTarget(agentId)

  const metrics = Promise.all([
    entry(() => collectCpuCores(sel, '1m')),
    entry(() => collectNetIo(`${sel},${PHYSICAL}`)),
    entry(() => collectKpi(sel)),
  ])
  const pve = remote.ok
    ? Promise.all([
        entry(() => getNodeStatus(remote.target)),
        entry(() => listGuests(remote.target)),
        entry(async () => (await listTasks(60, remote.target)).filter((t) => !NOISY_TASKS.has(t.type)).slice(0, 25)),
      ])
    : Promise.resolve([missing(remote.reason), missing(remote.reason), missing(remote.reason)])

  const [[cores, net, kpi], [host, guests, tasks]] = await Promise.all([metrics, pve])
  return {
    platform: remote.ok ? { ok: true, address: remote.address, node: remote.target.node } : remote,
    entries: {
      'fast.cpuCores': cores,
      'normal.netIo': net,
      'normal.kpi': kpi,
      'normal.hostStatus': host,
      'normal.guests': guests,
      'normal.tasks': tasks,
    },
  }
}
