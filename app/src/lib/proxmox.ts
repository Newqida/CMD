import axios, { AxiosInstance } from 'axios'
import { observeProxmox } from './metrics'

// A simple label from the axios URL: `/nodes/pve/lxc/130/status/current` → `/nodes/:node/lxc/:vmid/status/current`.
// Otherwise Prometheus would explode from cardinality (every VMID its own series).
function normalizeEndpoint(url?: string): string {
  if (!url) return 'unknown'
  const noQuery = url.split('?')[0]
  return noQuery
    .replace(/\/\d+/g, '/:id')
    .replace(/\/(nodes|storage|lxc|qemu)\/[^/]+/g, (_m, seg) => `/${seg}/:name`)
}

function instrument(client: AxiosInstance): AxiosInstance {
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

const proxmoxClient = instrument(axios.create({
  baseURL: `https://${process.env.PROXMOX_HOST}:${process.env.PROXMOX_PORT}/api2/json`,
  headers: {
    Authorization: `PVEAPIToken=${process.env.PROXMOX_TOKEN_ID}=${process.env.PROXMOX_TOKEN_SECRET}`,
  },
  httpsAgent: new (require('https').Agent)({ rejectUnauthorized: false }),
  timeout: 10000,
}))

export interface ProxmoxNode {
  node: string
  status: string
  cpu: number
  mem: number
  maxmem: number
  uptime: number
}

export interface ProxmoxVM {
  vmid: number
  name: string
  status: string
  type: 'lxc' | 'qemu'
  cpu: number
  mem: number
  maxmem: number
  uptime: number
  disk: number
  maxdisk: number
  diskread: number
  diskwrite: number
  netin: number
  netout: number
}

export async function getNodes(): Promise<ProxmoxNode[]> {
  try {
    const res = await proxmoxClient.get('/nodes')
    return res.data.data
  } catch {
    return []
  }
}

export async function getContainers(node: string): Promise<ProxmoxVM[]> {
  try {
    const res = await proxmoxClient.get(`/nodes/${node}/lxc`)
    return res.data.data.map((ct: ProxmoxVM) => ({ ...ct, type: 'lxc' as const }))
  } catch {
    return []
  }
}

export async function getVMs(node: string): Promise<ProxmoxVM[]> {
  try {
    const res = await proxmoxClient.get(`/nodes/${node}/qemu`)
    return res.data.data.map((vm: ProxmoxVM) => ({ ...vm, type: 'qemu' as const }))
  } catch {
    return []
  }
}

export async function getAllVMs(node: string): Promise<ProxmoxVM[]> {
  const [containers, vms] = await Promise.all([
    getContainers(node),
    getVMs(node),
  ])
  return [...containers, ...vms].sort((a, b) => a.vmid - b.vmid)
}

export async function getVMStatusDetailed(node: string, vmid: number, type: 'lxc' | 'qemu'): Promise<ProxmoxVM | null> {
  try {
    const endpoint = type === 'lxc' ? 'lxc' : 'qemu'
    const res = await proxmoxClient.get(`/nodes/${node}/${endpoint}/${vmid}/status/current`)
    return { ...res.data.data, type, vmid }
  } catch {
    return null
  }
}

export async function getAllVMsDetailed(node: string): Promise<ProxmoxVM[]> {
  const all = await getAllVMs(node)
  const detailed = await Promise.all(
    all.map(vm => getVMStatusDetailed(node, vm.vmid, vm.type))
  )
  return detailed.filter(Boolean) as ProxmoxVM[]
}

// --- Power management -------------------------------------------------------
// Separate axios client with the cc-power token (CMDPower role: VM.Audit + VM.PowerMgmt).
// Kept distinct from proxmoxClient so a leak of one secret doesn't grant the
// privileges of the other.
const powerClient = instrument(axios.create({
  baseURL: `https://${process.env.PROXMOX_HOST}:${process.env.PROXMOX_PORT}/api2/json`,
  headers: {
    Authorization: `PVEAPIToken=${process.env.PROXMOX_POWER_TOKEN_ID}=${process.env.PROXMOX_POWER_TOKEN_SECRET}`,
  },
  httpsAgent: new (require('https').Agent)({ rejectUnauthorized: false }),
  timeout: 15000,
}))

export type PowerAction = 'start' | 'shutdown' | 'reboot'

export async function vmPowerAction(
  node: string,
  vmid: number,
  type: 'lxc' | 'qemu',
  action: PowerAction,
): Promise<{ ok: true; upid: string } | { ok: false; error: string }> {
  try {
    const res = await powerClient.post(`/nodes/${node}/${type}/${vmid}/status/${action}`)
    return { ok: true, upid: res.data?.data ?? '' }
  } catch (e: unknown) {
    const err = e as { response?: { data?: { errors?: unknown; message?: string } }; message?: string }
    const detail =
      err?.response?.data?.errors ??
      err?.response?.data?.message ??
      err?.message ??
      'Unknown error'
    return { ok: false, error: typeof detail === 'string' ? detail : JSON.stringify(detail) }
  }
}

// --- Destroy (DELETE CT/VM) -------------------------------------------------
// PVE DELETE /nodes/{n}/{type}/{vmid} — destroys the guest completely
// (config + all disks + all snapshots). IRREVERSIBLE.
//
// Requires the CT/VM to be stopped — no --force, to avoid a shutdown
// race. The user must stop it first (or it is already stopped).
//
// Uses powerClient — the same token as for power actions (its CMDPower role
// on /vms has VM.Audit + VM.PowerMgmt; delete needs VM.Allocate — extend
// the role in Proxmox if needed). On 403 a detailed error
// goes back to the client, so it is clear the role must be extended.
export async function vmDestroy(
  node: string,
  vmid: number,
  type: 'lxc' | 'qemu',
): Promise<{ ok: true; upid: string } | { ok: false; error: string }> {
  try {
    const res = await powerClient.delete(`/nodes/${node}/${type}/${vmid}`, {
      params: {
        // purge=1 — removes the entry from the cluster job configs.
        // destroy-unreferenced-disks=1 — leaves no orphan disks in the storage.
        purge: 1,
        'destroy-unreferenced-disks': 1,
      },
    })
    return { ok: true, upid: res.data?.data ?? '' }
  } catch (e: unknown) {
    const err = e as { response?: { status?: number; data?: { errors?: unknown; message?: string } }; message?: string }
    const status = err?.response?.status
    const detail =
      err?.response?.data?.errors ??
      err?.response?.data?.message ??
      err?.message ??
      'Unknown error'
    const msg = typeof detail === 'string' ? detail : JSON.stringify(detail)
    return { ok: false, error: status === 403 ? `${msg} (the cc-power token needs the VM.Allocate role)` : msg }
  }
}

// --- Storage backups (vzdump) ----------------------------------------------
// List of backup files on a storage (content=backup) — vzdump-lxc-*.tar.zst etc.
export interface StorageBackup {
  volid:      string    // "Backups:backup/vzdump-lxc-140-2026_07_02-18_53_35.tar.zst"
  format:     string    // "tar.zst" / "vma.zst"
  size:       number    // compressed size, bytes
  ctime:      number    // Unix seconds
  vmid?:      number
  notes?:     string
  protected?: boolean
}

export async function getStorageBackups(node: string, storage: string): Promise<StorageBackup[]> {
  try {
    const res = await proxmoxClient.get(`/nodes/${node}/storage/${storage}/content`, {
      params: { content: 'backup' },
    })
    return (res.data?.data ?? []).map((b: {
      volid: string; format: string; size: number; ctime: number; vmid?: number;
      notes?: string; protected?: 0 | 1
    }) => ({
      volid:     b.volid,
      format:    b.format,
      size:      b.size,
      ctime:     b.ctime,
      vmid:      b.vmid,
      notes:     b.notes,
      protected: b.protected === 1,
    }))
  } catch {
    return []
  }
}

// --- Host details -----------------------------------------------------------
// /nodes/{node}/status gives the CPU model, sockets/cores/threads, total RAM,
// kernel/pve versions, uptime, loadavg, rootfs. DIMM modules and the LVM tree of sda
// need dmidecode/lsblk — that needs SSH, not implemented in this iteration.

// --- CT create --------------------------------------------------------------
// LXC template listing + LXC create. Uses powerClient (the CMDPower role
// extended with Datastore.AllocateSpace + Datastore.Audit + ACL on /storage).

export interface CtTemplate {
  volid: string   // "Data:vztmpl/debian-13-standard_13.1-2_amd64.tar.zst"
  size:  number   // bytes
  ctime: number   // unix seconds
}

export async function listCtTemplates(node: string, storage: string): Promise<CtTemplate[]> {
  try {
    const res = await powerClient.get(`/nodes/${node}/storage/${storage}/content`, {
      params: { content: 'vztmpl' },
    })
    return (res.data?.data ?? []).map((t: { volid: string; size: number; ctime: number }) => ({
      volid: t.volid,
      size:  t.size,
      ctime: t.ctime,
    }))
  } catch {
    return []
  }
}

export interface CtCreateOpts {
  vmid:         number
  hostname:     string
  ostemplate:   string            // "Data:vztmpl/debian-13-standard_...tar.zst"
  storage:      string            // rootfs storage, e.g. "Data"
  cores:        number
  memoryMb:     number
  swapMb?:      number
  diskGb:       number
  vlan:         number
  ipCidr?:      string            // e.g. "10.0.0.50/24" — empty means DHCP
  gateway?:     string            // e.g. "10.0.0.1" — empty means not set
  bridge?:      string            // default "vmbr0"
  password?:    string            // root password (min 5 chars for PVE)
  sshPublicKey?: string
  unprivileged?: boolean          // default true (safer)
  onboot?:      boolean           // default false
  start?:       boolean           // default false — the user starts it after creation
}

export async function createLxc(node: string, o: CtCreateOpts): Promise<
  { ok: true; upid: string } | { ok: false; error: string }
> {
  const params: Record<string, string | number> = {
    vmid:         o.vmid,
    hostname:     o.hostname,
    ostemplate:   o.ostemplate,
    storage:      o.storage,
    cores:        o.cores,
    memory:       o.memoryMb,
    swap:         o.swapMb ?? 0,
    // rootfs format: "<storage>:<size_gb>" (only for new disks on dir/zfs)
    rootfs:       `${o.storage}:${o.diskGb}`,
    unprivileged: o.unprivileged === false ? 0 : 1,
    onboot:       o.onboot  ? 1 : 0,
    start:        o.start   ? 1 : 0,
  }
  // Network: name=eth0,bridge=vmbr0,tag=<VLAN>,firewall=1,ip=<dhcp|CIDR>[,gw=<gw>]
  const netParts = [
    'name=eth0',
    `bridge=${o.bridge ?? 'vmbr0'}`,
    `tag=${o.vlan}`,
    'firewall=1',
    `ip=${o.ipCidr ?? 'dhcp'}`,
  ]
  if (o.gateway) netParts.push(`gw=${o.gateway}`)
  params.net0 = netParts.join(',')

  if (o.password)     params.password = o.password
  if (o.sshPublicKey) params['ssh-public-keys'] = o.sshPublicKey

  try {
    const res = await powerClient.post(`/nodes/${node}/lxc`, null, { params })
    return { ok: true, upid: res.data?.data ?? '' }
  } catch (e: unknown) {
    const err = e as { response?: { status?: number; data?: { errors?: unknown; message?: string } }; message?: string }
    const detail =
      err?.response?.data?.errors ??
      err?.response?.data?.message ??
      err?.message ??
      'Unknown error'
    return { ok: false, error: typeof detail === 'string' ? detail : JSON.stringify(detail) }
  }
}

export async function getNextVmid(): Promise<number | null> {
  try {
    const res = await proxmoxClient.get('/cluster/nextid')
    return parseInt(res.data?.data ?? '0', 10) || null
  } catch {
    return null
  }
}

