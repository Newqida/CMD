// A host snapshot reduced to what the equipment registry uses: host name, physical interfaces with MACs,
// disks with serials. Sources: the Go agent (agent/ → /api/agent/snapshot, v5, adds the system block from
// dmidecode and SMART health per disk) and the older shell script (deploy/host/cmd-sync → /api/sync/snapshot,
// v4). v5 and v4 are taken as sent, the older v3 is reduced to the same facts.
// The latest one per host lives in SNAPSHOTS_DIR; discovery reads it (lib/registry/discovery.ts).
import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { normalizeDisks, sameSerial, type DiskReading } from '@/lib/diskReadings'

export const SNAPSHOTS_DIR = process.env.SNAPSHOTS_DIR ?? '/backups/snapshots'
const MAX_ITEMS = 256

export const CHASSIS_KINDS = ['rack', 'tower', 'desktop', 'laptop', 'other'] as const
export type ChassisKind = (typeof CHASSIS_KINDS)[number]

export interface HostSnapshot {
  capturedAt: string
  /** `os` is what the machine calls its own system; a collected host has no other way to say it */
  /** virt — lxc, kvm …: not a machine of its own, so it has no place in a rack and no iron to list */
  host: { hostname: string; device: string; os?: string; virt?: string }
  /** the chassis as the firmware describes it (v5, dmidecode): matches a snapshot to a registry device by serial */
  /** kind (agent ≥ this release): rack / tower / desktop / laptop / other, from the SMBIOS chassis type */
  system?: { vendor: string; model: string; serial: string; uuid: string; kind?: ChassisKind }
  /** which agent sent it (v5) */
  agent?: { version: string; revision?: string }
  interfaces: { name: string; mac: string; state: string }[]
  disks: { name: string; model: string; serial: string; wwn: string; sizeBytes: number; health?: string; raid?: string; bay?: number }[]
  /** the boxes the disks stand in — the server's backplane, a shelf on a cable — bay by bay (agent ≥ 0.4.0) */
  enclosures?: { id: string; vendor: string; model: string; bays: { at: number; present: boolean; disk?: string }[]
    /** the cables it is reached by: the card's address and which of its outer sockets (agent ≥ 0.7.0) */
    paths?: { bus: string; port: number }[] }[]
  /** the expansion slots as the firmware lists them, and the card in each (agents after 0.4.0) */
  slots?: SnapSlot[]
  /** processors, memory modules, power supplies (agent ≥ 0.8.0) */
  parts?: SnapPart[]
}
export interface SnapPart { kind: 'cpu' | 'ram' | 'psu'; slot: string; manufacturer?: string; model?: string; serial?: string; sizeBytes?: number }
export interface SnapCard { name: string; class: string; ports: { name: string; up: boolean }[]; bus?: string }
/** number 0 — a card somebody put in, whose slot the machine cannot tell (its firmware could not be read) */
export interface SnapSlot { number: number; name: string; inUse: boolean; card?: SnapCard }

function sanitizeHostname(h: unknown): string | null {
  return typeof h === 'string' && h.length <= 64 && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(h) ? h : null
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const sizeOf = (v: unknown) => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, v)
  const m = typeof v === 'string' ? /^([\d.]+)([KMGTP]?)/i.exec(v) : null
  return m ? Number(m[1]) * 1024 ** ' KMGTP'.indexOf((m[2] || ' ').toUpperCase()) : 0
}

/** a RAID controller's virtual disk is not a physical disk */
export const VIRTUAL_DISK = /PERC|RAID|LOGICAL|VIRTUAL|MegaRAID|Smart Array/i

const HEALTH = ['ok', 'warn', 'fail']

const PCI = /^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/

function enclosuresOf(v: unknown): NonNullable<HostSnapshot['enclosures']> {
  return (Array.isArray(v) ? v : []).slice(0, 32).map((x) => (x ?? {}) as Record<string, unknown>).map((e) => ({
    id: /^[0-9a-f]{4,32}$/.test(str(e.id, 32)) ? str(e.id, 32) : '', vendor: str(e.vendor, 32), model: str(e.model, 32),
    bays: (Array.isArray(e.bays) ? e.bays : []).slice(0, MAX_ITEMS).map((x) => (x ?? {}) as Record<string, unknown>)
      .filter((b) => Number.isInteger(b.at) && Number(b.at) >= 0 && Number(b.at) < MAX_ITEMS)
      .map((b) => ({ at: Number(b.at), present: b.present === true, ...(str(b.disk, 32) ? { disk: str(b.disk, 32) } : {}) })),
    ...pathsOf(e.paths),
  })).filter((e) => e.bays.length > 0)
}

const PART_KINDS = ['cpu', 'ram', 'psu'] as const
export function normalizeParts(v: unknown): SnapPart[] {
  return (Array.isArray(v) ? v : []).slice(0, MAX_ITEMS).map((x) => (x ?? {}) as Record<string, unknown>).flatMap((p) => {
    const kind = PART_KINDS.find((k) => k === p.kind), slot = str(p.slot, 40)
    if (!kind || !slot) return []
    const out: SnapPart = { kind, slot }
    for (const k of ['manufacturer', 'model', 'serial'] as const) if (str(p[k], 120)) out[k] = str(p[k], 120)
    if (sizeOf(p.sizeBytes) > 0) out.sizeBytes = sizeOf(p.sizeBytes)
    return [out]
  })
}

function pathsOf(v: unknown): { paths?: { bus: string; port: number }[] } {
  const paths = (Array.isArray(v) ? v : []).slice(0, 8).map((x) => (x ?? {}) as Record<string, unknown>)
    .filter((p) => PCI.test(str(p.bus, 12)) && Number.isInteger(p.port) && Number(p.port) > 0 && Number(p.port) <= 8)
    .map((p) => ({ bus: str(p.bus, 12), port: Number(p.port) }))
  return paths.length ? { paths } : {}
}

function slotsOf(v: unknown): SnapSlot[] {
  return (Array.isArray(v) ? v : []).slice(0, 32).map((x) => (x ?? {}) as Record<string, unknown>)
    .filter((s) => Number.isInteger(s.number) && Number(s.number) >= 0 && Number(s.number) < 64)
    .map((s) => {
      const c = (s.card ?? null) as Record<string, unknown> | null
      const card = c && str(c.name, 96) ? {
        name: str(c.name, 96), class: /^[a-z]{2,12}$/.test(str(c.class, 12)) ? str(c.class, 12) : 'other',
        ports: (Array.isArray(c.ports) ? c.ports : []).slice(0, 8).map((p) => (p ?? {}) as Record<string, unknown>)
          .filter((p) => str(p.name, 24)).map((p) => ({ name: str(p.name, 24), up: p.up === true })),
        ...(PCI.test(str(s.bus, 12) || str(c.bus, 12)) ? { bus: str(s.bus, 12) || str(c.bus, 12) } : {}),
      } : undefined
      return { number: Number(s.number), name: str(s.name, 48), inUse: s.inUse === true, ...(card ? { card } : {}) }
    })
}

// containers see their host's /sys: the chassis and the disks they name are the host's, never their own
const CONTAINERS = ['lxc', 'lxc-libvirt', 'openvz', 'docker', 'podman', 'systemd-nspawn', 'rkt', 'wsl', 'proot', 'pouch', 'container-other']
const VM_MAKER = /qemu|kvm|bochs|vmware|virtualbox|innotek|xen|parallels|openstack|virtual machine/i

/** What a host runs in, or null for real iron. The agent says it (0.2.0 and later); for an older one the
 *  firmware's maker gives a VM away, and a guest of Proxmox its MAC — bc:24:11 is given to nothing else. */
function virtOf(said: string, system: { vendor: string; model: string } | undefined, macs: string[]): string | null {
  if (said) return said
  if (system && VM_MAKER.test(`${system.vendor} ${system.model}`)) return 'vm'
  return macs.length > 0 && macs.every((m) => m.startsWith('bc:24:11:')) ? 'lxc' : null
}

/** v5 and v4 as sent, v3 reduced to the same facts; null when the body is not a snapshot */
export function normalizeSnapshot(body: unknown): HostSnapshot | null {
  const s = body as Record<string, unknown> | null
  // a stored snapshot is already reduced (no version field)
  if (s && typeof s === 'object' && s.version === undefined && Array.isArray(s.interfaces) && Array.isArray(s.disks)) return normalizeSnapshot({ ...s, version: 4 })
  if (!s || typeof s !== 'object' || (s.version !== 3 && s.version !== 4 && s.version !== 5)) return null
  const host = (s.host ?? {}) as Record<string, unknown>
  const hostname = sanitizeHostname(host.hostname)
  const capturedAt = str(s.capturedAt, 40)
  if (!hostname || !/^[0-9TZ:.+-]+$/.test(capturedAt)) return null
  const modern = s.version === 4 || s.version === 5
  const rawIfaces = (modern ? s.interfaces : (s.network as Record<string, unknown> | undefined)?.interfaces) as unknown[] | undefined
  const rawDisks = (modern ? s.disks : (s.storage as Record<string, unknown> | undefined)?.blockDevices) as unknown[] | undefined
  const interfaces = (Array.isArray(rawIfaces) ? rawIfaces : []).slice(0, MAX_ITEMS).map((x) => x as Record<string, unknown>)
    .filter((x) => typeof x.mac === 'string' && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(x.mac) && x.mac !== '00:00:00:00:00:00')
    .map((x) => ({ name: str(x.name, 32), mac: (x.mac as string).toLowerCase(), state: str(x.state, 16) }))
  const disks = (Array.isArray(rawDisks) ? rawDisks : []).slice(0, MAX_ITEMS).map((x) => x as Record<string, unknown>)
    .filter((x) => str(x.serial, 120))
    .map((x) => ({
      name: str(x.name, 32), model: str(x.model, 120), serial: str(x.serial, 120), wwn: str(x.wwn, 64),
      sizeBytes: sizeOf(x.sizeBytes ?? x.size),
      ...(HEALTH.includes(str(x.health, 8)) ? { health: str(x.health, 8) } : {}),
      // behind a RAID controller (agent ≥ 0.6.0): whose, and the bay by the number printed on the server
      ...(str(x.raid, 64) ? { raid: str(x.raid, 64) } : {}),
      ...(Number.isInteger(x.bay) && Number(x.bay) >= 0 && Number(x.bay) < MAX_ITEMS ? { bay: Number(x.bay) } : {}),
    }))
  const sys = (s.system ?? {}) as Record<string, unknown>
  const system = str(sys.serial, 120) || str(sys.model, 120)
    ? {
        vendor: str(sys.vendor, 120), model: str(sys.model, 120), serial: str(sys.serial, 120), uuid: str(sys.uuid, 64),
        ...((CHASSIS_KINDS as readonly string[]).includes(str(sys.kind, 8)) ? { kind: str(sys.kind, 8) as ChassisKind } : {}),
      }
    : undefined
  const agentVersion = str(((s.agent ?? {}) as Record<string, unknown>).version, 32)
  const agentRevision = str(((s.agent ?? {}) as Record<string, unknown>).revision, 64)
  const virt = virtOf(/^[a-z0-9-]{1,24}$/.test(str(host.virt, 24)) ? str(host.virt, 24) : '', system, interfaces.map((i) => i.mac))
  const container = virt !== null && CONTAINERS.includes(virt)
  const enclosures = container ? [] : enclosuresOf(s.enclosures)
  const slots = container ? [] : slotsOf(s.slots)
  const parts = virt ? [] : normalizeParts(s.parts)
  return {
    capturedAt,
    host: { hostname, device: str(host.device, 64), ...(virt ? { virt } : {}), ...(str(host.os, 64) ? { os: str(host.os, 64) } : {}) },
    ...(system && !container ? { system } : {}),
    ...(agentVersion ? { agent: { version: agentVersion, ...(agentRevision ? { revision: agentRevision } : {}) } } : {}),
    interfaces,
    disks: container ? [] : disks,
    ...(enclosures.length ? { enclosures } : {}),
    ...(slots.length ? { slots } : {}),
    ...(parts.length ? { parts } : {}),
  }
}

/** The disks a server's management controller tells of, beside its snapshot: nothing on the server has to see them. */
export const bmcDisksFile = (hostname: string) => `${hostname}.disks`
const BMC_DISKS_GOOD_MS = 24 * 3600_000

/** A snapshot with the disks its management controller knows: those the system does not see are added, and the others
 *  learn which bay they are in. */
export function withBmcDisks(s: HostSnapshot, list: DiskReading[]): HostSnapshot {
  if (s.host.virt || !list.length) return s
  const disks = s.disks.map((d) => {
    const told = list.find((x) => sameSerial(x.serial, d.serial))
    return told && told.bay !== null && d.bay === undefined ? { ...d, bay: told.bay } : d
  })
  for (const x of list) {
    if (s.disks.some((d) => sameSerial(d.serial, x.serial))) continue
    disks.push({
      name: x.name, model: x.model, serial: x.serial, wwn: '', sizeBytes: x.sizeBytes,
      ...(x.health ? { health: x.health } : {}), ...(x.raid ? { raid: x.raid } : {}), ...(x.bay !== null ? { bay: x.bay } : {}),
    })
  }
  return { ...s, disks }
}

/** the latest snapshot of every host */
export async function readSnapshots(): Promise<HostSnapshot[]> {
  const files = await readdir(SNAPSHOTS_DIR).catch(() => [] as string[])
  const out: HostSnapshot[] = []
  for (const f of files.filter((x) => x.endsWith('.json'))) {
    const s = normalizeSnapshot(JSON.parse(await readFile(join(SNAPSHOTS_DIR, f), 'utf-8').catch(() => 'null')) as unknown)
    if (!s) continue
    const beside = files.includes(bmcDisksFile(s.host.hostname))
      ? JSON.parse(await readFile(join(SNAPSHOTS_DIR, bmcDisksFile(s.host.hostname)), 'utf-8').catch(() => 'null')) as { at?: number; disks?: unknown; parts?: unknown } | null
      : null
    if (!beside || Date.now() - Number(beside.at) >= BMC_DISKS_GOOD_MS) { out.push(s); continue }
    const whole = withBmcDisks(s, normalizeDisks(beside.disks)), told = s.host.virt ? [] : normalizeParts(beside.parts)
    // of each kind one teller: the system on the machine where it knows, its controller where it does not
    const more = told.filter((p) => !(s.parts ?? []).some((x) => x.kind === p.kind))
    out.push(more.length ? { ...whole, parts: [...(s.parts ?? []), ...more] } : whole)
  }
  return out
}
