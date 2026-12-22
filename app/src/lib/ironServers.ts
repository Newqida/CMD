// The iron of the servers for Setup → Modules: who tells the temperatures, fans and watts of each, and whether its fans
// can be set from CMD (lib/fanControl.ts). One row per server, whatever it is read by.

import { prisma } from '@/lib/prisma'
import { query } from '@/lib/collect/prom'
import { fansOfAll, type FanControl } from '@/lib/fanControl'
import { oneVoice, voiceOf } from '@/lib/ironVoice'
import { safeHost } from '@/lib/serverMetrics'
import { readSource } from '@/lib/sourceStore'

export interface IronServer {
  id: string; name: string; href: string
  /** controller — over the network, by its own login; inside — the system asks the same controller; null — nobody now */
  from: 'controller' | 'inside' | null
  /** iDRAC / iLO / XCC / BMC */
  controller: string
  protocol: 'redfish' | 'ipmi' | null
  fans: FanControl
}

/** What the makers call theirs. */
export const controllerName = (vendor: string): string =>
  /dell/i.test(vendor) ? 'iDRAC' : /hpe?\b|hewlett/i.test(vendor) ? 'iLO' : /lenovo|ibm/i.test(vendor) ? 'XCC' : 'BMC'

export async function ironServers(): Promise<IronServer[]> {
  const [agents, sources, rows, fans] = await Promise.all([
    prisma.agent.findMany({ where: { revokedAt: null }, select: { id: true, hostname: true, name: true }, orderBy: { hostname: 'asc' } }),
    prisma.source.findMany({ where: { kind: 'bmc', hostId: { not: null } }, select: { id: true, hostId: true } }),
    query('{__name__=~"ipmi_temperature_celsius|ipmi_fan_speed_rpm",cmd_host!=""}').then(oneVoice).catch(() => []),
    fansOfAll(),
  ])
  const out: IronServer[] = []
  for (const a of agents) {
    const row = rows.find((r) => r.metric.cmd_host === safeHost(a.hostname)), mine = sources.filter((s) => s.hostId === a.id)
    if (!row && !mine.length) continue
    const bmcs = (await Promise.all(mine.map((s) => readSource(s.id)))).flatMap((s) => (s?.bmc ? [s.bmc] : []))
    const from = voiceOf(row) === 'controller' ? 'controller' : row ? 'inside' : null
    out.push({
      id: a.id, name: a.name?.trim() || a.hostname, href: `/servers/${a.id}`, from,
      controller: controllerName(bmcs.map((b) => b.vendor).find(Boolean) ?? ''),
      protocol: from === 'controller' ? (row!.metric.cmd_via === 'redfish' || bmcs.some((b) => b.via === 'redfish') ? 'redfish' : 'ipmi') : row ? 'ipmi' : null,
      fans: fans.get(a.id)!,
    })
  }
  return out
}
