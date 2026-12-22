// The iron and the storage of one server that reports through an agent, in the shapes the cards of /platform read
// (TemperatureCard, FansCard, PowerCard, StorageSection, DisksCard). The readers are the installation's own ones
// (lib/collect), pointed at another machine: its metrics by cmd_host, its Proxmox through the tunnel.
//
// Nothing here is polled in the background: it is read while somebody has the page open. The storage layout asks
// Proxmox half a dozen questions, so it is kept for a few seconds — the page, the I/O chart and SMART share it.

import { prisma } from '@/lib/prisma'
import { TEMPLATES, templateForModel } from '@/lib/devices'
import { placeDisks } from '@/lib/shelves'
import { readSource } from '@/lib/sourceStore'
import { loadInventory } from '@/lib/inventory'
import { query } from '@/lib/collect/prom'
import { safeHost } from '@/lib/serverMetrics'
import { remoteTarget } from '@/lib/pveRemote'
import { readSnapshots, VIRTUAL_DISK } from '@/lib/registry/snapshot'
import type { SmartDisk } from '@/lib/collect/collectors/monitoring'
import { collectStorageLayout, type StorageLayout } from '@/lib/collect/storageLayout'
import type { PowerSnapshot } from '@/lib/collect/collectors/sensors'
import { readPower } from '@/lib/collect/collectors/sensors'

export const hostSel = (hostname: string) => `cmd_host="${safeHost(hostname)}"`

const LAYOUT_TTL_MS = 15_000
/** what a collector has read is in memory already: asking it costs nothing */
const STORED_TTL_MS = 4_000
const layouts = new Map<string, { until: number; value: Promise<StorageLayout | null> }>()

export function agentStorage(agent: { id: string; hostname: string }): Promise<StorageLayout | null> {
  const hit = layouts.get(agent.id)
  if (hit && Date.now() < hit.until) return hit.value
  const at = Date.now()
  const value = readLayout(agent, () => { const x = layouts.get(agent.id); if (x?.value === value) x.until = at + STORED_TTL_MS })
  layouts.set(agent.id, { until: at + LAYOUT_TTL_MS, value })
  // a failure is not worth remembering: the next look asks again
  value.catch(() => { if (layouts.get(agent.id)?.value === value) layouts.delete(agent.id) })
  return value
}

async function readLayout(agent: { id: string; hostname: string }, stored: () => void): Promise<StorageLayout | null> {
  const remote = await remoteTarget(agent.id)
  if (remote.ok && remote.collector) stored()
  return remote.ok
    ? collectStorageLayout({ target: remote.target, sel: hostSel(agent.hostname) })
    : layoutFromMetrics(agent.hostname)
}

const baseDev = (dev: string) => dev.replace(/^\/dev\//, '').replace(/^((?:nvme\d+n\d+|mmcblk\d+))p\d+$/, '$1').replace(/^((?:sd|vd|xvd|hd)[a-z]+)\d+$/, '$1')

/**
 * The storage of a machine with no Proxmox to ask: its file systems as the exporter mounts them and its disks as
 * the agent listed them. Pools stay empty — nobody told us of any. Null when there are no file systems at all.
 */
export async function layoutFromMetrics(hostname: string): Promise<StorageLayout | null> {
  const h = safeHost(hostname)
  const linux = `cmd_host="${h}",fstype!~"tmpfs|ramfs|overlay|squashfs|fuse.*|nsfs"`
  const [size, avail, winSize, winFree, snaps] = await Promise.all([
    query(`node_filesystem_size_bytes{${linux}}`), query(`node_filesystem_avail_bytes{${linux}}`),
    query(`windows_logical_disk_size_bytes{cmd_host="${h}",volume!~"HarddiskVolume.*"}`), query(`windows_logical_disk_free_bytes{cmd_host="${h}"}`),
    readSnapshots(),
  ])
  const free = new Map([...avail.map((r) => [r.metric.mountpoint, Number(r.value[1])] as const), ...winFree.map((r) => [r.metric.volume, Number(r.value[1])] as const)])
  const seen = new Set<string>()
  const mounts = [...size, ...winSize].map((r) => ({
    mount: r.metric.mountpoint ?? r.metric.volume ?? '', device: r.metric.device ?? '', type: r.metric.fstype ?? 'ntfs', total: Number(r.value[1]),
  })).filter((m) => m.mount && m.total > 0)
    // the same device mounted twice (a bind mount) is one file system; the shortest path names it
    .sort((a, b) => a.mount.length - b.mount.length)
    .filter((m) => { const k = m.device || m.mount; if (seen.has(k)) return false; seen.add(k); return true })
  const root = mounts.find((m) => m.mount === '/' || m.mount === 'C:') ?? mounts[0]
  if (!root) return null
  const used = (m: { mount: string; total: number }) => Math.max(0, m.total - (free.get(m.mount) ?? m.total))
  const disks = (snaps.find((s) => s.host.hostname === hostname)?.disks ?? []).map((d) => ({ dev: baseDev(d.name), model: d.model, serial: d.serial, type: '', size: d.sizeBytes }))
  const own = baseDev(root.device)
  // LVM and the like do not name a disk; on a machine with one disk there is nothing to guess
  const devices = disks.some((d) => d.dev === own) ? [own] : disks.length === 1 ? [disks[0].dev] : []
  return {
    root: { kind: 'disk', name: root.mount, used: used(root), total: root.total, devices },
    pools: [], lvm: [], disks,
    storages: mounts.filter((m) => m !== root).map((m) => ({ storage: m.mount, type: m.type, content: [], total: m.total, used: used(m), active: true, on: '' })),
  }
}

/** Linux drops the slash out of a name: Dell's PERC 6/i answers as PERC_6_i. */
const raidName = (model: string) => model.replace(/^(PERC \d+)[ _]([ie])$/i, '$1/$2')

/** The disks of a server each with the bay it stands in, and those behind its RAID controller that it only knows are there. */
export async function placedSmart(agentId: string, hostname: string, disks: SmartDisk[], layout: StorageLayout | null): Promise<SmartDisk[]> {
  const snap = (await readSnapshots()).find((s) => s.host.hostname === hostname)
  if (!snap || (!snap.enclosures && !disks.some((d) => d.bay !== undefined))) return disks
  const agent = await prisma.agent.findUnique({ where: { id: agentId }, select: { deviceId: true } })
  const device = agent?.deviceId ? await prisma.device.findUnique({ where: { id: agent.deviceId }, select: { templateId: true } }) : null
  const volume = layout?.disks.find((d) => VIRTUAL_DISK.test(d.model))
  return placeDisks(disks, snap, device?.templateId ?? templateForModel(snap.system?.model),
    volume && { name: raidName(volume.model), system: layout!.root.devices.includes(volume.dev) })
}

/** The controller CMD reads on this server, for the words beside the disks nobody can read: is it connected, and how. */
export async function controllerOf(agentId: string, hostname: string): Promise<{ host: string; via: string } | undefined> {
  const s = await prisma.source.findFirst({ where: { kind: 'bmc', hostId: agentId, status: 'ok' }, select: { id: true } })
  const bmc = s && (await readSource(s.id))?.bmc
  return bmc ? { host: hostname, via: bmc.via === 'ipmi' ? 'IPMI' : 'Redfish' } : undefined
}

/** What the machine draws, with the price of electricity and the rating of its power supplies for the card. */
export async function agentPower(agentId: string, hostname: string): Promise<PowerSnapshot> {
  const [reading, agent] = await Promise.all([
    readPower(hostSel(hostname)),
    prisma.agent.findUnique({ where: { id: agentId }, select: { deviceId: true } }),
  ])
  const device = agent?.deviceId ? await prisma.device.findUnique({ where: { id: agent.deviceId }, select: { templateId: true } }) : null
  const tpl = device?.templateId ? TEMPLATES[device.templateId] : undefined
  const psus = tpl?.kind === 'server' ? tpl.back.psus : undefined
  const el = loadInventory().electricity
  return {
    ...reading,
    price: el?.price && el.price > 0 ? el.price : null,
    currency: el?.currency ?? '',
    psuWatts: Number(psus?.spec?.match(/(\d+)\s*W/)?.[1] ?? 0),
    psuCount: psus?.count ?? 0,
    error: null,
  }
}
