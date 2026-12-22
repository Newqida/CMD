// Proxmox VE API — the power side: start/stop/reboot, destroy and CT creation with the PROXMOX_POWER_TOKEN_ID
// token (CMDPower role). A separate client from the read one in lib/proxmox.ts, so a leak of one secret does not
// grant the privileges of the other. Timing goes into the same cmd_proxmox_request_duration_seconds metric.

import axios from 'axios'
import { pveAgent } from '@/lib/pveTls'
import { PVE_BASE_URL, http, instrument, type PveTarget } from '@/lib/proxmox'

// --- Power management -------------------------------------------------------
// Separate axios client with the cc-power token (CMDPower role: VM.Audit + VM.PowerMgmt).
// Kept distinct from the read client so a leak of one secret doesn't grant the
// privileges of the other.
const powerClient = instrument(axios.create({
  baseURL: PVE_BASE_URL,
  headers: {
    Authorization: `PVEAPIToken=${process.env.PROXMOX_POWER_TOKEN_ID}=${process.env.PROXMOX_POWER_TOKEN_SECRET}`,
  },
  httpsAgent: pveAgent(),
  timeout: 15000,
}))

/** The same Proxmox with this token, for what lib/backupPlans.ts does (needs VM.Backup and Datastore.AllocateSpace). Without
 *  the second token it reads with the first and Proxmox refuses the rest. */
export const powerTarget = (): PveTarget => ({ http: process.env.PROXMOX_POWER_TOKEN_ID ? powerClient : http, node: process.env.PROXMOX_NODE ?? '' })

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

// Storages of the node that hold a content type (vztmpl — CT templates, rootdir — CT disks), active only.
async function storagesWith(node: string, content: 'vztmpl' | 'rootdir'): Promise<string[]> {
  const res = await powerClient.get(`/nodes/${node}/storage`, { params: { content, enabled: 1 } })
  return ((res.data?.data ?? []) as { storage: string; active?: number }[]).filter((st) => st.active !== 0).map((st) => st.storage)
}

/** CT templates on every storage that holds them — no storage name fixed in code. */
export async function listCtTemplates(node: string): Promise<CtTemplate[]> {
  try {
    const lists = await Promise.all((await storagesWith(node, 'vztmpl')).map(async (storage) =>
      ((await powerClient.get(`/nodes/${node}/storage/${encodeURIComponent(storage)}/content`, { params: { content: 'vztmpl' } })).data?.data ?? [])
        .map((t: { volid: string; size: number; ctime: number }) => ({ volid: t.volid, size: t.size, ctime: t.ctime }))))
    return lists.flat()
  } catch {
    return []
  }
}

/** Storages a new CT disk can go to. */
export async function listCtDiskStorages(node: string): Promise<string[]> {
  try { return await storagesWith(node, 'rootdir') } catch { return [] }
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
    ...(o.vlan > 0 ? [`tag=${o.vlan}`] : []),   // 0 — untagged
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
    const res = await http.get('/cluster/nextid')
    return parseInt(res.data?.data ?? '0', 10) || null
  } catch {
    return null
  }
}

