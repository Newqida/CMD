// Proxmox VE API — the one client of CMD.
//   read  — the PROXMOX_TOKEN_ID token (PVEAuditor): collectors, guest pages, backups
//   power — the PROXMOX_POWER_TOKEN_ID token (CMDPower): start/stop/reboot, create, destroy — lib/proxmoxPower.ts
// Every request is timed into cmd_proxmox_request_duration_seconds{endpoint,status}.

import axios, { type AxiosInstance } from 'axios'
import { pveAgent } from '@/lib/pveTls'
import { observeProxmox } from './metrics'

const PROXMOX_HOST = process.env.PROXMOX_HOST ?? ''
const PROXMOX_PORT = Number(process.env.PROXMOX_PORT ?? 8006)
/** base URL of the Proxmox API, shared with the power client (lib/proxmoxPower.ts) */
export const PVE_BASE_URL = `https://${PROXMOX_HOST}:${PROXMOX_PORT}/api2/json`
const PROXMOX_NODE = process.env.PROXMOX_NODE ?? ''
const TOKEN_ID = process.env.PROXMOX_TOKEN_ID ?? ''
const TOKEN_SECRET = process.env.PROXMOX_TOKEN_SECRET ?? ''

// A simple label from the axios URL: `/nodes/pve/lxc/130/status/current` → `/nodes/:node/lxc/:vmid/status/current`.
// Otherwise Prometheus would explode from cardinality (every VMID its own series).
function normalizeEndpoint(url?: string): string {
  if (!url) return 'unknown'
  const noQuery = url.split('?')[0]
  return noQuery
    .replace(/\/\d+/g, '/:id')
    .replace(/\/(nodes|storage|lxc|qemu)\/[^/]+/g, (_m, seg) => `/${seg}/:name`)
}

export function instrument(client: AxiosInstance): AxiosInstance {
  client.interceptors.request.use(config => {
    (config as { metadata?: { start: bigint } }).metadata = { start: process.hrtime.bigint() }
    return config
  })
  const done = (endpoint: string, start: bigint | undefined, status: number) => {
    if (!start) return
    const sec = Number(process.hrtime.bigint() - start) / 1e9
    observeProxmox(endpoint, status, sec)
  }
  client.interceptors.response.use(
    res => {
      const meta = (res.config as { metadata?: { start: bigint } }).metadata
      done(normalizeEndpoint(res.config.url), meta?.start, res.status)
      return res
    },
    err => {
      const meta = (err.config as { metadata?: { start: bigint } } | undefined)?.metadata
      done(normalizeEndpoint(err.config?.url), meta?.start, err.response?.status ?? 0)
      return Promise.reject(err)
    },
  )
  return client
}

export const http: AxiosInstance = instrument(axios.create({
  baseURL: PVE_BASE_URL,
  timeout: 8000,
  httpsAgent: pveAgent(),
  headers: TOKEN_ID && TOKEN_SECRET ? { Authorization: `PVEAPIToken=${TOKEN_ID}=${TOKEN_SECRET}` } : {},
}))

export function hasCredentials(): boolean {
  return Boolean(TOKEN_ID && TOKEN_SECRET)
}

/**
 * Which Proxmox a read goes to. Left out, it is this installation's own (from .env); given, it is another one —
 * the Proxmox of a server that reports through an agent, reached through the tunnel (lib/pveRemote.ts).
 */
export interface PveTarget { http: AxiosInstance; node: string }
const local = (): PveTarget | null => (hasCredentials() ? { http, node: PROXMOX_NODE } : null)

export interface ProxmoxGuest {
  vmid: number
  name: string
  type: 'qemu' | 'lxc'
  status: 'running' | 'stopped'
  cpu?: number
  cpus?: number
  mem?: number
  maxmem?: number
  disk?: number
  maxdisk?: number
  uptime?: number
  tags?: string
  // Cumulative I/O counters — the consumer computes the rate from the difference between ticks.
  netin?: number
  netout?: number
  diskread?: number
  diskwrite?: number
}

export async function listGuests(target?: PveTarget): Promise<ProxmoxGuest[]> {
  const t = target ?? local()
  if (!t) throw new Error('proxmox: no token configured')
  const [lxcRes, qemuRes] = await Promise.all([
    t.http.get(`/nodes/${t.node}/lxc`),
    t.http.get(`/nodes/${t.node}/qemu`),
  ])
  const lxc = (lxcRes.data.data ?? []).map((g: Record<string, unknown>) => ({
    ...g,
    type: 'lxc' as const,
  }))
  const qemu = (qemuRes.data.data ?? []).map((g: Record<string, unknown>) => ({
    ...g,
    type: 'qemu' as const,
  }))
  return [...lxc, ...qemu] as ProxmoxGuest[]
}

export interface HostStatus {
  cpu: { model: string; sockets: number; coresPerSocket: number; threads: number; mhz: number }
  memory: { used: number; total: number; free: number }
  swap: { used: number; total: number; free: number }
  rootfs: { used: number; total: number; avail: number }
  kernel: string
  pveVersion: string
  bootMode: string
  uptime: number
  loadavg: [number, number, number]
}

export interface ProxmoxStorage {
  storage: string;         // identifier (e.g. local)
  type: string;            // dir, zfspool, etc.
  content: string;         // comma-separated (images, rootdir, backup, iso, ...)
  active: number;          // 1 = mounted, 0 = offline
  enabled: number
  total: number;           // bytes
  used: number
  avail: number
  used_fraction: number
}

export async function listStorages(target?: PveTarget): Promise<ProxmoxStorage[]> {
  const t = target ?? local()
  if (!t) return []
  const res = await t.http.get(`/nodes/${t.node}/storage`)
  const rows = (res.data?.data ?? []) as Array<Record<string, unknown>>
  return rows.map((r) => ({
    storage:       String(r.storage ?? ''),
    type:          String(r.type ?? ''),
    content:       String(r.content ?? ''),
    active:        Number(r.active ?? 0),
    enabled:       Number(r.enabled ?? 0),
    total:         Number(r.total ?? 0),
    used:          Number(r.used ?? 0),
    avail:         Number(r.avail ?? 0),
    used_fraction: Number(r.used_fraction ?? 0),
  }))
}

export async function getNodeStatus(target?: PveTarget): Promise<HostStatus | null> {
  const t = target ?? local()
  if (!t) return null
  const res = await t.http.get(`/nodes/${t.node}/status`)
  const d = res.data?.data
  if (!d) return null
  return {
    cpu: {
      model: String(d.cpuinfo?.model ?? 'Unknown').replace(/\s+/g, ' ').trim(),
      sockets: d.cpuinfo?.sockets ?? 0,
      // Proxmox counts the cores of all sockets together
      coresPerSocket: Math.round((d.cpuinfo?.cores ?? 0) / Math.max(1, d.cpuinfo?.sockets ?? 1)),
      threads: d.cpuinfo?.cpus ?? 0,
      mhz: Math.round(parseFloat(d.cpuinfo?.mhz ?? '0')),
    },
    memory: { used: d.memory?.used ?? 0, total: d.memory?.total ?? 0, free: d.memory?.free ?? 0 },
    swap: { used: d.swap?.used ?? 0, total: d.swap?.total ?? 0, free: d.swap?.free ?? 0 },
    rootfs: { used: d.rootfs?.used ?? 0, total: d.rootfs?.total ?? 0, avail: d.rootfs?.avail ?? 0 },
    kernel: d['current-kernel']?.release ?? d.kversion ?? 'Unknown',
    pveVersion: String(d.pveversion ?? '').replace(/^pve-manager\//, '').split('/')[0],
    bootMode: d['boot-info']?.mode ?? 'unknown',
    uptime: d.uptime ?? 0,
    loadavg: [
      parseFloat(d.loadavg?.[0] ?? '0'),
      parseFloat(d.loadavg?.[1] ?? '0'),
      parseFloat(d.loadavg?.[2] ?? '0'),
    ],
  }
}

// CT/VM config (cores, memory, rootfs, net0, onboot, tags, ostype…) — for the /infrastructure/{vmid} page.
export async function getGuestConfig(type: 'lxc' | 'qemu', vmid: number, target?: PveTarget): Promise<Record<string, unknown> | null> {
  const t = target ?? local()
  if (!t) return null
  const res = await t.http.get(`/nodes/${t.node}/${type}/${vmid}/config`)
  return (res.data?.data ?? null) as Record<string, unknown> | null
}

// Node task history (Proxmox "Tasks" panel): newest first. Running tasks have no endtime and no status yet.
export interface ProxmoxTask {
  upid: string
  type: string
  id: string
  user: string
  start: number
  end: number | null
  state: 'running' | 'ok' | 'warning' | 'error'
  status: string
}

export async function listTasks(limit = 50, target?: PveTarget): Promise<ProxmoxTask[]> {
  const t = target ?? local()
  if (!t) return []
  const res = await t.http.get(`/nodes/${t.node}/tasks`, { params: { limit, source: 'all' } })
  return (res.data?.data ?? []).map((t: Record<string, unknown>) => {
    const status = String(t.status ?? '')
    const end = Number(t.endtime) || null
    const state: ProxmoxTask['state'] = !end && !status ? 'running'
      : status === 'OK' ? 'ok' : status.startsWith('WARNINGS') ? 'warning' : 'error'
    return {
      upid: String(t.upid ?? ''), type: String(t.type ?? ''), id: String(t.id ?? ''), user: String(t.user ?? ''),
      start: Number(t.starttime) || 0, end, state, status,
    }
  })
}

// Last hour of a CT/VM from the Proxmox RRD (1-minute averages): CPU (fraction of its cores),
// memory, network and disk rates. Needs only VM.Audit — works without Prometheus.
export interface GuestRrdPoint { ts: number; cpu: number; mem: number; netin: number; netout: number; diskread: number; diskwrite: number }

// timeframe 'day' gives 24 h at ~30 min points; target — another server's Proxmox (lib/pveRemote.ts)
export async function getGuestRrd(type: 'lxc' | 'qemu', vmid: number, timeframe: 'hour' | 'day' = 'hour', target?: PveTarget): Promise<GuestRrdPoint[]> {
  const t = target ?? local()
  if (!t) return []
  const res = await t.http.get(`/nodes/${t.node}/${type}/${vmid}/rrddata`, { params: { timeframe, cf: 'AVERAGE' } })
  return (res.data?.data ?? [])
    .filter((p: Record<string, unknown>) => p.cpu !== undefined)
    .map((p: Record<string, number>) => ({
      ts: p.time, cpu: p.cpu ?? 0, mem: p.mem ?? 0,
      netin: p.netin ?? 0, netout: p.netout ?? 0, diskread: p.diskread ?? 0, diskwrite: p.diskwrite ?? 0,
    }))
}

// ── Storage layout: ZFS pools (with the vdev tree), LVM volume groups, the physical disk list ──
export interface PveZfsPool { name: string; size: number; alloc: number; free: number; frag: number; dedup: number; health: string }
export interface PveZfsNode { name: string; state?: string; leaf?: number; read?: number; write?: number; cksum?: number; msg?: string; children?: PveZfsNode[] }
export interface PveZfsDetail { name: string; state: string; scan?: string; errors?: string; status?: string; action?: string; children: PveZfsNode[] }
export interface PveDisk { devpath: string; model: string; serial: string; wwn: string; by_id_link: string; size: number; type: string; used: string; rpm: number | string }
export interface PveLvm { name: string; size: number; free: number; pvs: string[] }

export async function listZfsPools(target?: PveTarget): Promise<PveZfsPool[]> {
  const t = target ?? local()
  if (!t) return []
  return (await t.http.get(`/nodes/${t.node}/disks/zfs`)).data?.data ?? []
}
export async function getZfsPool(name: string, target?: PveTarget): Promise<PveZfsDetail | null> {
  const t = target ?? local()
  if (!t) return null
  return (await t.http.get(`/nodes/${t.node}/disks/zfs/${encodeURIComponent(name)}`)).data?.data ?? null
}
export async function listPhysicalDisks(target?: PveTarget): Promise<PveDisk[]> {
  const t = target ?? local()
  if (!t) return []
  return (await t.http.get(`/nodes/${t.node}/disks/list`)).data?.data ?? []
}
export async function listLvm(target?: PveTarget): Promise<PveLvm[]> {
  const t = target ?? local()
  if (!t) return []
  const vgs = ((await t.http.get(`/nodes/${t.node}/disks/lvm`)).data?.data?.children ?? []) as { name: string; size: number; free: number; children?: { name: string }[] }[]
  return vgs.map((v) => ({ name: v.name, size: v.size, free: v.free, pvs: (v.children ?? []).map((c) => c.name) }))
}

// Storage definitions (datacenter level): where a storage lives — zfspool → pool, dir → path, lvm/lvmthin → vgname.
export interface PveStorageConfig { storage: string; type: string; path?: string; pool?: string; vgname?: string; thinpool?: string }
export async function listStorageConfig(target?: PveTarget): Promise<PveStorageConfig[]> {
  const t = target ?? local()
  if (!t) return []
  return (await t.http.get('/storage')).data?.data ?? []
}

// Backups (vzdump) on every active storage of the node that holds them — the storage name is not fixed in code.
export interface BackupContent { volid: string; vmid?: number; format?: string; size: number; ctime: number; protected?: number; notes?: string }
/** `storages` — those that did answer: a copy missing from any other is not known to be gone. */
export async function listBackupContent(target?: PveTarget): Promise<{ copies: BackupContent[]; storages: string[] }> {
  const t = target ?? local()
  if (!t) return { copies: [], storages: [] }
  const all = ((await t.http.get(`/nodes/${t.node}/storage`, { params: { content: 'backup', enabled: 1 } })).data?.data ?? []) as { storage: string; active?: number; content?: string }[]
  const lists = await Promise.allSettled(all.filter((st) => st.active !== 0 && (!st.content || st.content.includes('backup'))).map(async (st) => ({
    storage: st.storage,
    copies: ((await t.http.get(`/nodes/${t.node}/storage/${encodeURIComponent(st.storage)}/content`, { params: { content: 'backup' } })).data?.data ?? []) as BackupContent[],
  })))
  const told = lists.flatMap((l) => (l.status === 'fulfilled' ? [l.value] : []))
  return { copies: told.flatMap((l) => l.copies), storages: told.map((l) => l.storage) }
}
