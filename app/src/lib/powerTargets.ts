// What can be switched off at a site, and by whom.
//
// Only a BMC answers for power here. A machine reports itself over its own agent, but an operating system
// that has stopped answering is exactly when power matters, so the lever has to be the board that stays
// awake: the BMC the site's collector already reads over Redfish. Nothing else is offered — a switch or a
// PDU would cut a room, not a machine, and that is a different decision with a different blast radius.
import { readDeviceReports } from './registry/deviceReport'
import { prisma } from './prisma'

export interface PowerTarget {
  /** the address the collector itself reported; the agent refuses anything it does not already read */
  target: string
  /** what to show: the name the box gave, falling back to vendor and model, then to the address */
  label: string
  vendor: string
  model: string
  /** the collector that will carry the action out */
  collectorId: string
  collectorHost: string
}

/** The name a person recognises, built from what the box actually said about itself. */
export function targetLabel(d: { name: string; vendor: string; model: string; address: string }): string {
  if (d.name) return d.name
  const iron = [d.vendor, d.model].filter(Boolean).join(' ')
  return iron || d.address
}

/**
 * The BMCs of one site that can be acted on right now: reported by a collector of that site which the hub
 * granted power. A collector without the grant still reports its BMCs — they are simply not offered as
 * levers, which is the honest answer to "why is there no button".
 */
export async function powerTargetsOfSite(siteId: number): Promise<PowerTarget[]> {
  const collectors = await prisma.agent.findMany({
    where: { siteRefId: siteId, isCollector: true, mayPower: true, revokedAt: null },
    select: { id: true, hostname: true },
  })
  if (collectors.length === 0) return []
  const byId = new Map(collectors.map((c) => [c.id, c.hostname]))

  const reports = await readDeviceReports()
  const out: PowerTarget[] = []
  for (const r of reports) {
    const host = byId.get(r.collector)
    if (!host) continue
    for (const d of r.devices) {
      if (d.kind !== 'bmc') continue
      out.push({
        target: d.address,
        label: targetLabel(d),
        vendor: d.vendor,
        model: d.model,
        collectorId: r.collector,
        collectorHost: host,
      })
    }
  }
  return out.sort((a, b) => a.label.localeCompare(b.label))
}
