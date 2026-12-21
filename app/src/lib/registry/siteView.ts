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

// Editors write layout/metrics as free JSON, so give them the same shape site.json gets from its validator
// (lib/site/schema.ts): metric values are strings or string lists. A number there would make the hardware
// collector throw for every device.
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function metricsOf(raw: unknown): RackEntry['metrics'] | undefined {
  if (!isObj(raw)) return undefined
  const m: Record<string, string | string[]> = {}
  for (const [k, v] of Object.entries(raw)) {
    if (Array.isArray(v)) { const a = v.map(text).filter((x): x is string => !!x); if (a.length) m[k] = a }
    else if (text(v)) m[k] = text(v) as string
  }
  return Object.keys(m).length ? (m as RackEntry['metrics']) : undefined
}

function layoutOf(raw: unknown): Partial<RackEntry> {
  if (!isObj(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const k of ['attachedTo', 'pool', 'raid']) if (text(raw[k])) out[k] = text(raw[k])
  if (raw.fanControl === true) out.fanControl = true
  for (const k of ['cards', 'usbLinks']) if (Array.isArray(raw[k])) out[k] = (raw[k] as unknown[]).filter(isObj)
  return out as Partial<RackEntry>
}

// which devices make the rack
const RACKED = { status: { not: 'decommissioned' }, monitored: true, templateId: { not: null }, rackId: { not: null } }
/** The devices behind the rack of loadInventory(), as they are stored — what the site editor's rack form changes */
export const registryRackRows = () => prisma.device.findMany({ where: RACKED, select: { id: true, slug: true, name: true, templateId: true, layout: true, metrics: true, siteId: true } })

export async function refreshRegistrySite(): Promise<{ rack: number; devices: number }> {
  const rows = await prisma.device.findMany({
    where: { status: { not: 'decommissioned' } },
    orderBy: [{ rackId: 'asc' }, { positionU: 'desc' }, { name: 'asc' }],
    include: { interfaces: { select: { mac: true, ips: true, kind: true } } },
  })
  const rack: RackEntry[] = rows.filter((d) => d.monitored && d.templateId && d.rackId !== null).map((d) => {
    const entry: RackEntry = { device: d.slug, template: d.templateId as string, title: d.name, ...layoutOf(d.layout) }
    const metrics = metricsOf(d.metrics)
    if (metrics) entry.metrics = metrics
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
