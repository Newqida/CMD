// A switch a site's collector reads, as a page of its own: what it is, its ports with their traffic, who sits behind
// each of them, and the traffic over time. Everything comes from the collector's last answer and the metric store —
// opening the page asks the switch nothing.
import { prisma } from '@/lib/prisma'
import { queryRange } from '@/lib/collect/prom'
import { deviceSlug } from '@/lib/registry/discovery'
import { matchTemplate } from '@/lib/registry/matchTemplate'
import { readSnapshots } from '@/lib/registry/snapshot'
import { readSource } from '@/lib/sourceStore'
import { switchPorts, type PortRow } from '@/lib/sourcePorts'
import { HISTORY_RANGES, type TempRange } from '@/lib/collect/diskTempHistory'

export interface SwitchPortRow extends PortRow { behind: string[] }
export interface SwitchPage {
  id: string; siteId: number
  name: string; vendor: string; model: string; serial: string; firmware: string; address: string
  templateId: string | null
  /** its card in Inventory, once somebody recorded it */
  deviceId: number | null
  online: boolean; at: string | null; uptime: number
  ports: SwitchPortRow[]
}

const FRESH_MS = 10 * 60_000

/** MAC → the name people know its owner by: registry devices, servers' own ports, guests of the read Proxmoxes. */
async function owners(): Promise<Map<string, string>> {
  const [ifaces, snaps, sources] = await Promise.all([
    prisma.interface.findMany({ where: { mac: { not: null } }, select: { mac: true, device: { select: { name: true } } } }),
    readSnapshots(),
    prisma.source.findMany({ where: { kind: 'proxmox' }, select: { id: true } }),
  ])
  const out = new Map<string, string>()
  for (const s of sources) {
    for (const [ask, r] of Object.entries((await readSource(s.id))?.readings ?? {})) {
      const vmid = /\/(?:lxc|qemu)\/(\d+)\/config/.exec(ask)?.[1]
      if (!vmid || !r.data || typeof r.data !== 'object') continue
      const c = r.data as Record<string, unknown>
      const name = `${typeof c.hostname === 'string' ? c.hostname : typeof c.name === 'string' ? c.name : ''} ${vmid}`.trim()
      for (const mac of macsOf(c)) out.set(mac, name)
    }
  }
  for (const s of snaps) for (const i of s.interfaces) if (i.mac) out.set(i.mac.toLowerCase(), s.host.hostname)
  for (const i of ifaces) if (i.mac) out.set(i.mac.toLowerCase(), i.device.name)
  return out
}

/** the addresses of a guest's network cards ("name=eth0,…,hwaddr=…" and "virtio=…,bridge=…") */
export const macsOf = (config: Record<string, unknown>): string[] =>
  Object.entries(config).flatMap(([k, v]) => (/^net\d+$/.test(k) && typeof v === 'string' ? v.match(/([0-9a-f]{2}:){5}[0-9a-f]{2}/gi) ?? [] : [])).map((m) => m.toLowerCase())

/** the source behind the id, or null when there is no such switch */
export const switchSource = (id: string) =>
  prisma.source.findFirst({ where: { id, kind: 'snmp' }, select: { id: true, siteId: true, name: true, address: true, lastOkAt: true } })

export async function switchPage(src: NonNullable<Awaited<ReturnType<typeof switchSource>>>): Promise<SwitchPage> {
  const [stored, ports, who] = await Promise.all([readSource(src.id), switchPorts(src.id), owners()])
  const d = stored?.device
  const device = d ? await prisma.device.findFirst({
    where: { OR: [{ slug: deviceSlug(d) }, ...(d.serial ? [{ serial: d.serial }] : [])] }, select: { id: true, name: true, templateId: true },
  }) : null
  const learned = stored?.switch?.learned ?? {}
  return {
    id: src.id, siteId: src.siteId,
    name: device?.name || src.name || d?.name || src.address, vendor: d?.vendor ?? '', model: d?.model ?? '', serial: d?.serial ?? '', firmware: d?.firmware ?? '', address: src.address,
    templateId: device?.templateId ?? (d ? matchTemplate(d.vendor, d.model)?.id ?? null : null), deviceId: device?.id ?? null,
    online: Date.now() - (src.lastOkAt?.getTime() ?? 0) < FRESH_MS, at: stored?.at ?? null, uptime: stored?.switch?.uptime ?? 0,
    ports: ports.map((p) => ({ ...p, behind: [...new Set((learned[String(p.index)] ?? []).flatMap((m) => who.get(m) ?? []))].sort() })),
  }
}

export interface TrafficPoint { ts: number; rx: number | null; tx: number | null }

/** Bytes a second in and out: one port, or all of them together. */
export async function switchTraffic(id: string, range: TempRange, port: number | null): Promise<TrafficPoint[]> {
  const cfg = HISTORY_RANGES[range]
  const end = Math.floor(Date.now() / 1000)
  // the counters are read every half minute: a shorter window would hold a single reading and no rate
  const window = Math.max(180, cfg.step * 2)
  const sel = `cmd_source="${id}"${port !== null ? `,ifindex="${port}"` : ''}`
  const read = (metric: string) => queryRange(`sum(rate(${metric}{${sel}}[${window}s]))`, end - cfg.seconds, end, cfg.step)
  const [rx, tx] = await Promise.all([read('cmd_port_receive_bytes_total'), read('cmd_port_transmit_bytes_total')])
  const out = new Map<number, TrafficPoint>()
  const put = (key: 'rx' | 'tx', rows: typeof rx) => {
    for (const [ts, v] of rows[0]?.values ?? []) {
      const p = out.get(ts) ?? { ts, rx: null, tx: null }
      p[key] = Number(v)
      out.set(ts, p)
    }
  }
  put('rx', rx); put('tx', tx)
  return [...out.values()].sort((a, b) => a.ts - b.ts)
}
