// What a device is made of, recorded without anybody typing it in: its ports by its model, and the processors, memory,
// power supplies and cards it reports itself. Pure: lib/registry/discovery.ts reads the database and writes the outcome.
import { TEMPLATES } from '@/lib/devices'
import { modelPorts } from '@/lib/portNames'
import { anchorsOf, type DrawIface } from '@/lib/rackDrawing'
import type { HostSnapshot } from './snapshot'

export interface PortToAdd { deviceId: number; name: string; kind: 'ethernet' | 'sfp' | 'bmc' }

/** A device whose ports nobody can ask for: what the model has is what there is. A server that reports for itself names
 *  its own network ports, so of its model only the socket of the management controller is taken. */
export function portsToAdd(
  d: { id: number; role: string; templateId: string | null }, ifaces: DrawIface[],
  /** names a person deleted here: they do not come back */
  dropped: ReadonlySet<string>,
  /** its own ports are known from an agent, or will be */
  reports: boolean,
): PortToAdd[] {
  const tpl = d.templateId ? TEMPLATES[d.templateId] : undefined
  if (!tpl) return []
  const wanted: { name: string; was?: string; kind: PortToAdd['kind'] }[] = [...modelPorts(tpl)]
  if (tpl.kind === 'server' || tpl.kind === 'tower') {
    const bmc = tpl.kind === 'server' ? tpl.back.bmc.label : tpl.back.bmc
    // once an agent is there, the record takes the MAC and the system's own name for it
    if (!reports) for (let i = 1; i <= tpl.back.nics.count; i++) wanted.push({ name: `eth${i}`, was: `${tpl.back.nics.prefix || 'LAN'}${i}`, kind: 'ethernet' })
    if (bmc) wanted.push({ name: bmc, kind: 'bmc' })
  }
  const own = ifaces.filter((i) => i.deviceId === d.id)
  const names = new Set(own.map((i) => i.name.toLowerCase()))
  // a port somebody called "Port 1" or "25" is the same socket under another name
  const socket = (i: { name: string; kind: string }) => anchorsOf({ id: 0, deviceId: d.id, ...i }, [], d.role, undefined, tpl)[0]
  const taken = new Set(own.flatMap((i) => socket(i) ?? []))
  // of a port with a jack and a cage, either end of a cable drawn to it means that port
  const number = (a: string) => a.replace(/^(nic|sfp):/, 'port:')
  const numbers = new Set([...taken].map(number))
  return wanted.filter((w) => {
    if ([w.name, w.was ?? w.name].some((n) => names.has(n.toLowerCase()) || dropped.has(n.toLowerCase()))) return false
    const at = socket(w)
    return !at || !(taken.has(at) || (d.role !== 'server' && d.role !== 'pc' && d.role !== 'storage' && numbers.has(number(at))))
  }).map((w) => ({ deviceId: d.id, name: w.name, kind: w.kind }))
}

/** The record a network port of an agent belongs to when nothing has its MAC yet: the one made by the model for the same
 *  socket, still without a MAC. Its cable stays with it. */
export function placeholderFor(name: string, reported: string[], own: (DrawIface & { mac: string | null })[], prefix: string): number | null {
  const at = [...reported].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).indexOf(name)
  if (at < 0) return null
  return own.find((i) => !i.mac && [`eth${at + 1}`, `${prefix || 'LAN'}${at + 1}`.toLowerCase()].includes(i.name.toLowerCase()))?.id ?? null
}

export interface PartSeen { kind: 'cpu' | 'ram' | 'psu' | 'nic' | 'card'; slot: string; manufacturer: string | null; model: string | null; serial: string | null; sizeBytes: number | null }

/** Everything replaceable a snapshot tells of, disks aside: they have a place of their own. */
export function partsOf(s: HostSnapshot): PartSeen[] {
  if (s.host.virt) return []
  const parts: PartSeen[] = (s.parts ?? []).map((p) => ({
    kind: p.kind, slot: p.slot, manufacturer: p.manufacturer || null, model: p.model || null, serial: p.serial || null, sizeBytes: p.sizeBytes || null,
  }))
  for (const sl of s.slots ?? []) {
    // a disk on a PCIe adapter is a disk; a card without a slot of its own is named by its address on the bus
    if (!sl.card || sl.card.class === 'nvme') continue
    const slot = sl.number > 0 ? `PCIe ${sl.number}` : sl.card.bus ? `PCI ${sl.card.bus}` : ''
    if (slot) parts.push({ kind: sl.card.class === 'ethernet' ? 'nic' : 'card', slot, manufacturer: null, model: sl.card.name, serial: null, sizeBytes: null })
  }
  // many a board writes the name of the supply where its place should be, the same one for both: they are counted then
  const supplies = parts.filter((p) => p.kind === 'psu')
  if (supplies.some((p) => !/\d\s*$/.test(p.slot) || p.slot.includes(',')) || new Set(supplies.map((p) => p.slot)).size < supplies.length) {
    supplies.forEach((p, i) => {
      if (p.slot && !p.model?.includes(p.slot)) p.model = [p.slot, p.model].filter(Boolean).join(' ')
      p.slot = `PSU${i + 1}`
    })
  }
  // two parts under one name would fight for one record every round
  const seen = new Set<string>()
  return parts.filter((p) => { const k = `${p.kind}|${p.slot}`; if (!p.slot || seen.has(k)) return false; seen.add(k); return true })
}

export interface PartRecord { id: number; deviceId: number; kind: string; slot: string | null; model: string | null; serial: string | null; status: string; manualFields: string[] }
export interface PartChange { id?: number; data: Record<string, unknown>; summary: string }

/** What has to change in the records of one device for them to say what it says. A record a person made or edited is left
 *  alone; a part that is gone is marked as removed, never deleted. */
export function partChanges(deviceId: number, seen: PartSeen[], records: PartRecord[]): PartChange[] {
  const out: PartChange[] = []
  const own = records.filter((r) => r.deviceId === deviceId)
  const same = (a: string | null, b: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()
  const known = new Set<number>()
  for (const p of seen) {
    const label = [p.slot, p.model, p.serial].filter(Boolean).join(' · ')
    const r = own.find((x) => !known.has(x.id) && p.serial && same(x.serial, p.serial)) ?? own.find((x) => !known.has(x.id) && (x.kind === p.kind || (p.kind === 'nic' && x.kind === 'card')) && sameSlot(x.slot, p.slot))
    if (!r) { out.push({ data: { deviceId, ...p, status: 'active' }, summary: label }); continue }
    known.add(r.id)
    const data: Record<string, unknown> = {}
    for (const k of ['slot', 'model', 'serial'] as const) if (p[k] && !r.manualFields.includes(k) && !(k === 'slot' ? sameSlot(r.slot, p.slot) : same(r[k], p[k]))) data[k] = p[k]
    if (r.status === 'removed' && !r.manualFields.includes('status')) data.status = 'active'
    if (Object.keys(data).length) out.push({ id: r.id, data, summary: label })
  }
  // silence about a whole kind is not an empty machine: the tool that tells of it may be missing
  const kinds = new Set(seen.map((p) => p.kind as string))
  for (const r of own) {
    if (known.has(r.id) || !kinds.has(r.kind) || r.status === 'removed' || r.manualFields.length) continue
    out.push({ id: r.id, data: { status: 'removed' }, summary: [r.slot, r.model, r.serial].filter(Boolean).join(' · ') })
  }
  return out
}

/** "2", "Slot 2" and "PCIe 2" are one slot */
function sameSlot(a: string | null, b: string | null): boolean {
  const n = (v: string | null) => (v ?? '').trim().toLowerCase().replace(/^(pcie|slot|pcie slot)\s*(?=\d+$)/, '')
  return n(a) === n(b)
}
