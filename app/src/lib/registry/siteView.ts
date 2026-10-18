// The registry as the site description the rest of CMD reads (lib/inventory.ts → rack and devices): monitored
// devices with a template and a rack become the rack diagram, every device with a MAC labels switch ports.
// Refreshed after each registry write and by a collector; while the registry has no such devices,
// site.json keeps working unchanged (no downtime during the move).
import { prisma } from '@/lib/prisma'
import type { RackEntry } from '@/lib/devices'
import type { DeviceInventory, DeviceKind } from '@/lib/inventory'

export interface RegistrySite { rack: RackEntry[]; devices: DeviceInventory[] }
const G = globalThis as unknown as { __cmdRegistrySite?: RegistrySite | null; __cmdSiteVersion?: number }

const KIND: Record<string, DeviceKind> = { server: 'server', storage: 'other', switch: 'switch', router: 'router', ap: 'ap', pc: 'pc' }
const LAYOUT_KEYS = ['cards', 'usbLinks', 'raid', 'pool', 'fanControl', 'attachedTo'] as const

export async function refreshRegistrySite(): Promise<{ rack: number; devices: number }> {
  const rows = await prisma.device.findMany({
    where: { status: { not: 'decommissioned' } },
    orderBy: [{ rackId: 'asc' }, { positionU: 'desc' }, { name: 'asc' }],
    include: { interfaces: { select: { mac: true, ips: true, kind: true } } },
  })
  const rack: RackEntry[] = rows.filter((d) => d.monitored && d.templateId && d.rackId !== null).map((d) => {
    const layout = (d.layout ?? {}) as Record<string, unknown>
    const entry: RackEntry = { device: d.slug, template: d.templateId as string, title: d.name }
    for (const k of LAYOUT_KEYS) if (layout[k] !== undefined) (entry as unknown as Record<string, unknown>)[k] = layout[k]
    if (d.metrics) entry.metrics = d.metrics as RackEntry['metrics']
    return entry
  })
  const devices: DeviceInventory[] = rows.filter((d) => d.interfaces.some((i) => i.mac || i.ips.length)).map((d) => {
    const ip = d.interfaces.flatMap((i) => i.ips).map((x) => x.split('/')[0])[0]
    const macs = d.interfaces.map((i) => i.mac).filter((m): m is string => !!m)
    return { id: d.slug, kind: KIND[d.role] ?? 'other', name: d.name, ...(ip ? { ip } : {}), ...(macs.length ? { macs } : {}) }
  })
  const next = rack.length || devices.length ? { rack, devices } : null
  if (JSON.stringify(next) !== JSON.stringify(G.__cmdRegistrySite ?? null)) {
    G.__cmdRegistrySite = next
    G.__cmdSiteVersion = (G.__cmdSiteVersion ?? 0) + 1   // loadInventory() re-reads
  }
  return { rack: rack.length, devices: devices.length }
}
