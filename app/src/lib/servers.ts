// Servers of the site for the Dashboard "Server" section: from site.json → rack (entries with a server template).
// For every server — where its readings are in Prometheus: ipmi_exporter (job + optional instance) and node_exporter.
// No servers in rack (a site without site.json) — one server: the Proxmox host with job="ipmi".

import { loadInventory, hostInstance, type Inventory } from '@/lib/inventory'
import { rackOfKind } from '@/lib/devices'

export interface ServerTarget {
  device: string
  title: string
  /** PromQL label matchers of this server's ipmi_exporter rows, e.g. job="ipmi",instance="bmc1"; null — no BMC readings */
  ipmi: string | null
  /** node_exporter instance (hwmon temperatures) */
  instance: string
  /** the Proxmox host itself — fan control goes over SSH to it */
  isHost: boolean
  fanControl: boolean
  /** one PSU rating in watts from the template ("717 W · hot-plug"), 0 — unknown */
  psuWatts: number
  psuCount: number
}

export function serverTargets(inv: Inventory = loadInventory()): ServerTarget[] {
  const host = hostInstance(inv)
  const list = rackOfKind(inv.rack, 'server')
  if (list.length === 0) {
    return [{ device: 'server', title: inv.host.displayName || inv.host.name || 'Server', ipmi: 'job="ipmi"', instance: host, isHost: true, fanControl: false, psuWatts: 0, psuCount: 0 }]
  }
  const jobOf = (i: number) => list[i].entry.metrics?.ipmiJob ?? 'ipmi'
  return list.map(({ entry, tpl, title }, i) => {
    const job = jobOf(i)
    const inst = entry.metrics?.ipmiInstance
    // several servers in one job without ipmiInstance: only the first gets the readings, otherwise they would be mixed
    const shared = !inst && list.findIndex((x, j) => jobOf(j) === job && !x.entry.metrics?.ipmiInstance) !== i
    const instance = entry.metrics?.instance ?? host
    const psus = tpl.back.psus
    return {
      device: entry.device,
      title,
      ipmi: shared ? null : inst ? `job="${job}",instance="${inst}"` : `job="${job}"`,
      instance,
      isHost: instance === host,
      fanControl: entry.fanControl === true,
      psuWatts: Number(psus?.spec?.match(/(\d+)\s*W/)?.[1] ?? 0),
      psuCount: psus?.count ?? 0,
    }
  })
}

/** The device id of the Proxmox host server (the first one if none matches) — for places that show one server. */
export function hostServerDevice(inv: Inventory = loadInventory()): string {
  const list = serverTargets(inv)
  return (list.find((s) => s.isHost) ?? list[0]).device
}
