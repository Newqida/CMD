// The facts the hardware drawing on /infrastructure needs about registry devices and agent servers, reduced to
// plain data: which ports have a link, which bays hold a disk and how it is, and where each registry cable ends on
// the drawn face (`nic:2`, `sfp:25`, `bmc` …). Pure — no React, no database — so it is tested on its own.
import type { HostSnapshot, SnapCard } from '@/lib/registry/snapshot'
import { socketStates, type Medium, type Sockets } from '@/lib/switchFace'
import { portNumber } from '@/lib/portNames'
import type { DeviceTemplate } from '@/lib/devices'
import { ownDisks, type PlacedDisk } from '@/lib/shelves'

export interface MachineLive {
  /** physical network ports, in the order the template numbers them (nic:1, nic:2 …) */
  nics: { name: string; up: boolean; medium?: Medium }[]
  /** at — the bay, counted from zero, where the box itself says it; hidden — behind a RAID controller, only its presence is known */
  disks: { name: string; model: string; serial?: string; sizeBytes: number; health: string | null; at?: number; hidden?: boolean }[]
  /** when the snapshot was taken */
  at: string
  /** the cards in the expansion slots, by slot number, as the machine itself reports them */
  cards?: Record<number, SnapCard>
  /** cards somebody put in whose slot the machine cannot tell */
  loose?: SnapCard[]
  /** the machine reports its slots, so one with no card named is an empty one */
  slotsKnown?: boolean
}

/** bridges, bonds, tunnels and the like: not a socket on the chassis */
const VIRTUAL_NIC = /^(lo|vmbr|br|virbr|docker|veth|tap|fwbr|fwpr|fwln|bond|vlan|wg|tun|tailscale|zt|cali|flannel|cni|kube)/i
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

/** is this interface name a socket on the chassis (not a bridge, a VLAN, a tunnel or Wi-Fi) */
export const physicalNic = (name: string) => !!name && !name.includes('.') && !name.includes('@') && !VIRTUAL_NIC.test(name) && !/^(wl|ww)/.test(name)

/** the ports and disks of a snapshot, as the drawing wants them */
export function liveOf(s: HostSnapshot | undefined): MachineLive | undefined {
  if (!s) return undefined
  const nics = s.interfaces
    .filter((i) => physicalNic(i.name))
    .sort((a, b) => byName(a.name, b.name))
    .map((i) => ({ name: i.name, up: i.state.toLowerCase() === 'up' }))
  const cards: NonNullable<MachineLive['cards']> = {}
  for (const sl of s.slots ?? []) if (sl.card && sl.number > 0) cards[sl.number] = sl.card
  const loose = (s.slots ?? []).flatMap((sl) => (sl.card && sl.number === 0 ? [sl.card] : []))
  return { nics, disks: liveDisks(ownDisks(s)), at: s.capturedAt, ...(Object.keys(cards).length ? { cards } : {}), ...(loose.length ? { loose } : {}), ...(s.slots?.length ? { slotsKnown: true } : {}) }
}

export const liveDisks = (disks: PlacedDisk[]): MachineLive['disks'] => disks.map((d) => ({
  name: d.name, model: d.model, serial: d.serial, sizeBytes: d.sizeBytes, health: d.health ?? null,
  ...(d.at !== undefined ? { at: d.at } : {}), ...(d.hidden ? { hidden: true } : {}),
}))

/** Which disk stands in which place, counted from zero: as the box says, or in the order they are listed when none of
 *  them has a place of its own. */
export function disksByBay(disks: MachineLive['disks'], bayCount: number): Map<number, MachineLive['disks'][number]> {
  const told = disks.filter((d) => d.at !== undefined)
  const list = told.length ? told.map((d) => [d.at as number, d] as const)
    : disks.filter((d) => !/^(loop|zram|ram|nbd|sr|md|dm-)/.test(d.name)).map((d, i) => [i, d] as const)
  return new Map(list.filter(([i]) => i < bayCount))
}

export interface DrawIface { id: number; deviceId: number; name: string; kind: string; systemName?: string | null }

const MGMT = /^(bmc|idrac|ilo|ipmi|imm|mgmt|oob)/i

/**
 * Where an interface of a device sits on its drawn face, best guess first. A switch or router numbers its ports
 * (`25`, `Port 25`, `1/0/25`, `ge-0/0/25` → port 25); a server's ports are counted in name order
 * (eno1, eno2 … or nic0, nic1 … → nic:1, nic:2), the order the agent reports them in when it does. `wan` and `lan1`
 * are where the model has them.
 */
export function anchorsOf(iface: DrawIface, siblings: DrawIface[], role: string, live?: MachineLive, tpl?: DeviceTemplate): string[] {
  const n = iface.name.trim()
  const explicit = /^(nic|sfp|usb|sas):\S+$/i.exec(n)
  if (explicit) return [n.toLowerCase()]
  if (/^(I\/O|Controller)\s?\S*:\S/i.test(n)) return [n]
  if (iface.kind === 'bmc' || MGMT.test(n)) return ['bmc', 'mgmt']
  const num = /(\d+)\s*$/.exec(n)
  // the back of a patch panel is numbered like its front
  if (role === 'patch' && num && /^(rear|back)/i.test(n)) return [`punch:${num[1]}`]
  if (role === 'switch' || role === 'router' || role === 'ap' || role === 'patch') {
    const known = portNumber(tpl, n)
    if (known) return iface.kind === 'sfp' ? [`sfp:${known}`, `nic:${known}`] : [`nic:${known}`, `sfp:${known}`]
    if (num) return iface.kind === 'sfp' ? [`sfp:${num[1]}`, `nic:${num[1]}`] : [`nic:${num[1]}`, `sfp:${num[1]}`]
    return []
  }
  if (iface.kind === 'sfp' && num) return [`sfp:${Number(num[1]) + 1}`, `sfp:${num[1]}`]
  // a server: the place of this port among the device's own sockets
  const real = (s: DrawIface) => s.systemName ?? s.name.trim()
  const order = live?.nics.length ? live.nics.map((x) => x.name) : siblings.filter((s) => s.kind === 'ethernet' && physicalNic(real(s))).map(real).sort(byName)
  const i = order.indexOf(real(iface))
  return i >= 0 ? [`nic:${i + 1}`] : []
}

export type PortHealth = { up: boolean | null; lost?: boolean }

const NO_SOCKETS: Sockets = { nic: new Set(), sfp: new Set() }

/** Link state of the ports, each in the socket the link is really in: nic:1 … sfp:25. `sockets` — what the model has
 *  (lib/switchFace.ts); `fresh` false — the machine is silent, and what it said last is no longer known to be so. */
export function livePorts(live: MachineLive | undefined, sockets: Sockets = NO_SOCKETS, fresh = true): Record<string, PortHealth> {
  return socketStates((live?.nics ?? []).map((x, i) => ({ n: i + 1, port: { up: fresh ? x.up : null, medium: x.medium } })), sockets)
}

export type BayHealth = 'ok' | 'warn' | 'bad'
export interface DrawComponent { deviceId: number; kind: string; slot: string | null; status: string; model: string | null; sizeBytes: number | null }

/**
 * What stands in each bay. Disks the registry knows by bay number win; without them the disks the agent sees
 * stand where disksByBay puts them.
 */
export function bayStates(firstBay: number, bayCount: number, components: DrawComponent[], live?: MachineLive):
  Record<number, { h: BayHealth; title: string }> {
  const out: Record<number, { h: BayHealth; title: string }> = {}
  const placed = components.filter((c) => c.kind === 'disk' && c.status !== 'removed' && c.slot !== null && /^\d+$/.test(c.slot.trim()))
  if (placed.length) {
    for (const c of placed) out[Number(c.slot)] = { h: c.status === 'failed' ? 'bad' : 'ok', title: [c.model, size(c.sizeBytes)].filter(Boolean).join(' ') }
    return out
  }
  disksByBay(live?.disks ?? [], bayCount).forEach((d, i) => {
    out[firstBay + i] = { h: d.health === 'fail' ? 'bad' : d.health === 'warn' ? 'warn' : 'ok', title: [d.name, d.model, size(d.sizeBytes)].filter(Boolean).join(' · ') }
  })
  return out
}

/**
 * The cards the registry records in the expansion slots, by slot number ("2", "PCIe 2"): for a server whose firmware
 * nobody can read, such as one read over the network. The server's SAS interfaces are the ports of its card when
 * there is one card only; with several, nothing says whose they are.
 */
export function recordedCards(components: DrawComponent[], ifaces: DrawIface[]): Record<number, { name: string; sas: string[] }> {
  const placed = components.flatMap((c) => {
    const n = c.kind === 'card' && c.status !== 'removed' && c.model ? /(\d+)\s*$/.exec(c.slot ?? '') : null
    return n ? [{ n: Number(n[1]), name: c.model as string }] : []
  })
  const sas = placed.length === 1 ? ifaces.flatMap((i) => /^sas:(\S+)$/i.exec(i.name.trim())?.[1].toLowerCase() ?? []).sort(byName) : []
  return Object.fromEntries(placed.map((c) => [c.n, { name: c.name, sas }]))
}

export const size = (b: number | null) => !b ? '' : b >= 1e12 ? `${(b / 1e12).toFixed(1)} TB` : b >= 1e9 ? `${Math.round(b / 1e9)} GB` : `${Math.round(b / 1e6)} MB`
