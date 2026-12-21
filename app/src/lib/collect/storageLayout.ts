// Storage layout of the node — for the Dashboard "Storage" section, from the Proxmox API only (works on any site):
//   root     — what the Proxmox root file system lives on: ZFS rpool, LVM (usually "pve") or a plain disk
//   pools    — every ZFS pool: size, health, fragmentation, last scrub, errors and the vdev tree
//              (data raidz/mirror/disks, special, logs, cache, spares) with the block devices of every disk
//   lvm      — LVM volume groups
//   storages — every Proxmox storage (dir, zfspool, lvmthin, nfs…) with its content types
// Block device names (sda…) let the I/O chart sum node_exporter's node_disk_* per pool, vdev or disk.

import {
  getNodeStatus, getZfsPool, listLvm, listPhysicalDisks, listStorages, listStorageConfig, listZfsPools, hasCredentials,
  type PveDisk, type PveTarget, type PveZfsNode,
} from '@/lib/proxmox'
import { query } from './prom'
import { hostInstance, prometheusConfigured } from '@/lib/inventory'

export interface LayoutDisk { dev: string; model: string; serial: string; type: string; size: number; state: string; errors: number }
export interface LayoutVdev { name: string; kind: string; state: string; disks: LayoutDisk[] }
export interface LayoutGroup { role: 'data' | 'special' | 'logs' | 'cache' | 'spares' | 'dedup'; vdevs: LayoutVdev[] }
export interface LayoutPool {
  name: string; health: string; size: number; alloc: number; free: number; frag: number; dedup: number
  scan: { kind: 'scrub' | 'resilver' | 'none'; running: boolean; percent: number | null; at: number | null; errors: number | null; text: string }
  errors: string; status: string
  groups: LayoutGroup[]
}
export interface StorageLayout {
  root: { kind: 'zfs' | 'lvm' | 'disk'; name: string; used: number; total: number; devices: string[] }
  pools: LayoutPool[]
  lvm: { name: string; size: number; free: number; devices: string[] }[]
  /** on: what the storage lives on — "zfs:<pool>", "lvm:<vg>", "root" or "" (unknown, e.g. NFS) */
  storages: { storage: string; type: string; content: string[]; total: number; used: number; active: boolean; on: string }[]
  disks: { dev: string; model: string; serial: string; type: string; size: number }[]
}

const short = (devpath: string) => devpath.replace(/^\/dev\//, '')
const baseDev = (dev: string) => dev.replace(/^(nvme\d+n\d+)p\d+$/, '$1').replace(/^([a-z]+)\d+$/, '$1')

// "/dev/disk/by-id/wwn-0x5000c5001f435a0b-part1" or "ata-…-part2" or "sdb1" → the physical disk
function findDisk(name: string, disks: PveDisk[]): PveDisk | undefined {
  const id = name.replace(/^\/dev\/disk\/by-id\//, '').replace(/^\/dev\//, '').replace(/-part\d+$/, '')
  return disks.find((d) => (d.wwn && d.wwn !== 'unknown' && id === `wwn-${d.wwn}`)
    || d.by_id_link?.endsWith(`/${id}`) || short(d.devpath) === baseDev(id))
}

function vdevKind(name: string): string {
  const m = name.match(/^(raidz\d?|mirror|draid\d?|spare|replacing)/)
  return m ? m[1].replace(/^raidz$/, 'raidz1') : 'disk'
}

// "scrub repaired 0B in 00:27:58 with 0 errors on Thu Oct  1 14:13:59 2026", "scrub in progress since …  12.3% done"
function parseScan(text = ''): LayoutPool['scan'] {
  const kind = /resilver/.test(text) ? 'resilver' : /scrub/.test(text) ? 'scrub' : 'none'
  const running = /in progress/.test(text)
  const pct = text.match(/([\d.]+)% done/)
  const errs = text.match(/with (\d+) errors/)
  const on = text.match(/ on (\w{3} \w{3} +\d+ [\d:]+ \d{4})/)
  const at = on ? Date.parse(on[1].replace(/ +/g, ' ')) : NaN
  return { kind, running, percent: pct ? Number(pct[1]) : null, at: Number.isFinite(at) ? Math.floor(at / 1000) : null, errors: errs ? Number(errs[1]) : null, text }
}

function leafDisk(n: PveZfsNode, disks: PveDisk[]): LayoutDisk {
  const d = findDisk(n.name, disks)
  return {
    dev: d ? short(d.devpath) : n.name.replace(/^.*\//, ''),
    model: d?.model?.replace(/_/g, ' ') ?? n.name.replace(/^.*\//, ''),
    serial: d?.serial ?? '',
    type: d?.type ?? '',
    size: d?.size ?? 0,
    state: n.state ?? '',
    errors: (n.read ?? 0) + (n.write ?? 0) + (n.cksum ?? 0),
  }
}

/** remote — another server's Proxmox and the label matcher of its metrics; left out, this installation's own */
export async function collectStorageLayout(remote?: { target: PveTarget; sel: string }): Promise<StorageLayout | null> {
  if (!remote && !hasCredentials()) return null
  const target = remote?.target
  const sel = remote?.sel ?? `instance="${hostInstance()}"`
  const [poolList, disks, lvmRaw, storagesRaw, config, node, mounts] = await Promise.all([
    // pools, disks, storages and node status are the core of the view: if one fails the collector fails and the
    // last layout stays on screen as stale (an empty pool list would look like "no pools").
    // LVM, storage config and mount points only add detail.
    listZfsPools(target), listPhysicalDisks(target), listLvm(target).catch(() => []),
    listStorages(target), listStorageConfig(target).catch(() => []), getNodeStatus(target),
    // mount points of the host: which device or dataset is behind a directory storage
    prometheusConfigured() ? query(`node_filesystem_size_bytes{${sel},fstype!~"tmpfs|overlay|squashfs",mountpoint!~".*/\\\\.zfs/snapshot/.*"}`).catch(() => []) : Promise.resolve([]),
  ])

  const pools: LayoutPool[] = await Promise.all(poolList.map(async (p) => {
    const det = await getZfsPool(p.name, target)
    const top = det?.children?.find((c) => c.name === p.name)
    const groups: LayoutGroup[] = []
    const toVdevs = (nodes: PveZfsNode[] = []): LayoutVdev[] => nodes.map((v) => v.leaf
      ? { name: leafDisk(v, disks).dev, kind: 'disk', state: v.state ?? '', disks: [leafDisk(v, disks)] }
      : { name: v.name, kind: vdevKind(v.name), state: v.state ?? '', disks: (v.children ?? []).flatMap((c) => c.leaf ? [leafDisk(c, disks)] : (c.children ?? []).map((x) => leafDisk(x, disks))) })
    if (top) groups.push({ role: 'data', vdevs: toVdevs(top.children) })
    for (const c of det?.children ?? []) {
      if (c.name === p.name) continue
      const role = (['special', 'logs', 'cache', 'spares', 'dedup'] as const).find((r) => r === c.name)
      if (role) groups.push({ role, vdevs: toVdevs(c.children) })
    }
    return {
      name: p.name, health: p.health, size: p.size, alloc: p.alloc, free: p.free, frag: p.frag, dedup: p.dedup,
      scan: parseScan(det?.scan), errors: det?.errors ?? '', status: det?.status ?? '', groups,
    }
  }))

  const lvm = lvmRaw.map((v) => ({ name: v.name, size: v.size, free: v.free, devices: Array.from(new Set(v.pvs.map((x) => baseDev(short(x))))) }))
  const poolDevices = (name: string) => Array.from(new Set(pools.find((p) => p.name === name)?.groups.flatMap((g) => g.vdevs.flatMap((v) => v.disks.map((d) => d.dev))) ?? []))

  // root: ZFS rpool (installed on ZFS) → LVM "pve" (the default installer) → the disk marked "BIOS boot"/"EFI"
  const rootfs = node?.rootfs ?? { used: 0, total: 0 }
  const rpool = pools.find((p) => p.name === 'rpool')
  const pve = lvm.find((v) => v.name === 'pve') ?? (lvm.length === 1 ? lvm[0] : undefined)
  const bootDisk = disks.find((d) => /BIOS boot|EFI/i.test(d.used))
  const root: StorageLayout['root'] = rpool ? { kind: 'zfs', name: 'rpool', used: rootfs.used, total: rootfs.total, devices: poolDevices('rpool') }
    : pve ? { kind: 'lvm', name: pve.name, used: rootfs.used, total: rootfs.total, devices: pve.devices }
    : { kind: 'disk', name: bootDisk ? short(bootDisk.devpath) : '/', used: rootfs.used, total: rootfs.total, devices: bootDisk ? [short(bootDisk.devpath)] : [] }

  // what a storage lives on: zfspool → its pool, lvm/lvmthin → the volume group, dir → by its mount point
  // (the dataset of a ZFS pool, /dev/mapper/<vg>-<lv>, or the root file system)
  const mountList = mounts.map((m) => ({ mp: m.metric.mountpoint ?? '', dev: m.metric.device ?? '', fs: m.metric.fstype ?? '' }))
    .sort((a, b) => b.mp.length - a.mp.length)
  const onOf = (name: string): string => {
    const c = config.find((x) => x.storage === name)
    if (!c) return ''
    if (c.pool) return `zfs:${c.pool.split('/')[0]}`
    if (c.vgname) return `lvm:${c.vgname}`
    if (!c.path) return ''
    const byPath = pools.find((p) => c.path === `/${p.name}` || c.path!.startsWith(`/${p.name}/`))
    const m = mountList.find((x) => c.path === x.mp || c.path!.startsWith(x.mp === '/' ? '/' : `${x.mp}/`))
    if (m && m.fs === 'zfs') return m.mp === '/' ? 'root' : `zfs:${m.dev.split('/')[0]}`
    // a host read over its API tells of the root alone: a path under a pool's name is that pool's, not the root's
    if (m && m.mp === '/') return byPath ? `zfs:${byPath.name}` : 'root'
    const vg = m?.dev.match(/^\/dev\/mapper\/([^-]+(?:--[^-]+)*)-/)?.[1]?.replace(/--/g, '-')
    if (vg) return `lvm:${vg}`
    return byPath ? `zfs:${byPath.name}` : c.path.startsWith('/var/lib/vz') ? 'root' : ''
  }
  const storages = storagesRaw.map((s) => ({
    storage: s.storage, type: s.type, content: (s.content ?? '').split(',').filter(Boolean),
    total: s.total, used: s.used, active: !!s.active, on: onOf(s.storage),
  }))

  return {
    root, pools, lvm, storages,
    disks: disks.map((d) => ({ dev: short(d.devpath), model: d.model?.replace(/_/g, ' ') ?? '', serial: d.serial ?? '', type: d.type, size: d.size })),
  }
}

// The role of every physical disk by its serial number, derived from the layout — for the SMART table and the
// hardware diagram, so no hand-written disk_role labels are needed: "system" for the root disks,
// "<pool>: raidz" / "mirror" / "stripe" / "special" / "log" / "l2arc" / "spare" for pool members
// (a disk split into partitions for several groups gets them joined with "+").
const GROUP_ROLE: Record<string, string> = { special: 'special', logs: 'log', cache: 'l2arc', spares: 'spare', dedup: 'dedup' }
export function diskRoles(layout: StorageLayout): Map<string, string> {
  const out = new Map<string, string[]>()
  const add = (serial: string, role: string) => { if (serial) out.set(serial, Array.from(new Set([...(out.get(serial) ?? []), role]))) }
  const serialOf = new Map(layout.disks.map((d) => [d.dev, d.serial]))
  for (const dev of layout.root.devices) add(serialOf.get(dev) ?? '', 'system')
  for (const p of layout.pools) {
    for (const g of p.groups) {
      for (const v of g.vdevs) {
        const role = g.role === 'data' ? (v.kind.startsWith('raidz') || v.kind.startsWith('draid') ? 'raidz' : v.kind === 'disk' ? 'stripe' : v.kind) : GROUP_ROLE[g.role] ?? g.role
        for (const d of v.disks) add(d.serial || serialOf.get(d.dev) || '', `${p.name}: ${role}`)
      }
    }
  }
  return new Map(Array.from(out.entries()).map(([k, v]) => {
    const pool = v.find((x) => x.includes(': '))?.split(': ')[0]
    return [k, pool ? `${pool}: ${v.map((x) => x.split(': ').pop()).join('+')}` : v.join('+')]
  }))
}
