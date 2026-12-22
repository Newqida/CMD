// The cards in a server's slots and the cables between machines, as the machines themselves tell them: a SAS card
// knows which of its sockets a disk shelf is reached through, a switch knows whose address it hears on which port.
// Nobody types these in; what Inventory records about the same two devices wins over them. Pure, tested on its own.
import type { HostSnapshot, SnapCard } from '@/lib/registry/snapshot'
import { physicalNic, type MachineLive } from '@/lib/rackDrawing'
import type { FaceElement } from '@/lib/face/types'

export interface PlacedCard {
  name: string
  /** the card's address on the bus, by which a cable finds it */
  bus: string
  /** the machine did not say which slot: the first free one is drawn, and the tip admits it */
  guessed: boolean
  ports: { name: string; kind: 'sas' | 'rj45'; up: boolean }[]
}

/** "Broadcom SAS9300-8e" and "LSI 9300-8e" are one card: the number is what makers and resellers agree on */
const cardNumber = (name: string) => /\d{3,5}(?:-\d{1,2}[ei]?)?/i.exec(name)?.[0].toLowerCase() ?? name.trim().toLowerCase()

/**
 * What stands in each slot. A card the machine names with its slot goes there; one it names without a slot (nobody
 * could read the firmware) goes where Inventory says a card of that number is, else into the first free slot. A card
 * only a person recorded is drawn too, lit by nothing.
 */
export function placeCards(live: Pick<MachineLive, 'cards' | 'loose'> | undefined, recorded: Record<number, { name: string; sas: string[] }>, slots: number[]): Record<number, PlacedCard> {
  const out: Record<number, PlacedCard> = {}
  const loose = [...(live?.loose ?? [])]
  let sasCards = 0
  const put = (n: number, card: SnapCard | undefined, name: string, sas: string[], guessed = false) => {
    const outside = (card?.ports ?? []).filter((p) => /^sas:/i.test(p.name))
    // the sockets of a second SAS card would answer to the names of the first
    const prefix = (outside.length || sas.length) && sasCards++ ? `${n}.` : ''
    const ports: PlacedCard['ports'] = outside.length
      ? outside.map((p, i) => ({ name: prefix + (sas[i] ?? p.name.slice(4)), kind: 'sas', up: p.up }))
      : sas.length ? sas.map((p) => ({ name: prefix + p, kind: 'sas' as const, up: false }))
        : card?.class === 'ethernet' ? card.ports.map((p) => ({ name: p.name, kind: 'rj45', up: p.up })) : []
    out[n] = { name, bus: card?.bus ?? '', guessed, ports }
  }
  for (const [k, r] of Object.entries(recorded)) {
    const n = Number(k)
    const at = loose.findIndex((c) => cardNumber(c.name) === cardNumber(r.name))
    put(n, live?.cards?.[n] ?? (at >= 0 ? loose.splice(at, 1)[0] : undefined), r.name, r.sas)
  }
  for (const [k, c] of Object.entries(live?.cards ?? {})) if (!(Number(k) in out)) put(Number(k), c, c.name, [])
  for (const c of loose) {
    // a RAID controller without a slot of its own usually sits on the board, not in the back of the server
    const free = c.class === 'raid' && !c.ports.length ? undefined : slots.find((n) => !(n in out))
    if (free !== undefined) put(free, c, c.name, [], true)
  }
  return out
}

/** One cable a machine tells of itself: from a socket of its own to a machine beside it. */
export interface LiveWire {
  kind: 'sas' | 'copper'
  /** the socket: of a card by its bus and number, or an anchor of the drawing (nic:2) */
  card?: { bus: string; port: number }
  anchor?: string
  /** the machine at the far end, and the sockets it may be there, best guess first */
  to: string
  toName: string
  toAnchors: string[]
  toPort: string
}

const SAS_IN = /^(DP-?1|P1|SAS ?1|IN|1)$/i

/** The socket a cable to a shelf goes into: the first inlet of each I/O module in turn, the way two cables are plugged. */
export function shelfInlets(rear: FaceElement[]): string[] {
  return rear.filter((e) => e.type === 'io' && e.label).sort((a, b) => a.y - b.y || a.x - b.x).flatMap((e) => {
    const name = (e.names ?? []).map((n) => n.split(':')[0]).find((n) => SAS_IN.test(n))
    return name ? [`${e.label}:${name}`] : []
  })
}

/** The cables to one shelf: one per path the server sees it by. */
export function shelfWires(paths: { bus: string; port: number }[], shelf: { key: string; name: string; rear: FaceElement[] }): LiveWire[] {
  const inlets = shelfInlets(shelf.rear)
  return [...paths].sort((a, b) => a.bus.localeCompare(b.bus) || a.port - b.port).map((p, i) => {
    const inlet = inlets.length ? inlets[i % inlets.length] : undefined
    return { kind: 'sas', card: p, to: shelf.key, toName: shelf.name, toAnchors: inlet ? [inlet] : [], toPort: inlet ?? '' }
  })
}

const mac = (m: string) => m.trim().toLowerCase()

/**
 * The network cables of one switch: a port that hears the socket of exactly one of our machines has that machine on
 * it (its virtual machines are heard there as well). A port that hears several is a way to another switch.
 */
export function switchWires(sw: { key: string; name: string; ports: { macs: string[]; medium?: 'rj45' | 'sfp' }[] }, machines: { key: string; snap: HostSnapshot }[]): { from: string; wire: LiveWire }[] {
  const owner = new Map<string, { key: string; nic: number }>()
  for (const m of machines) {
    const nics = m.snap.interfaces.filter((i) => physicalNic(i.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    nics.forEach((i, n) => { if (!owner.has(mac(i.mac))) owner.set(mac(i.mac), { key: m.key, nic: n + 1 }) })
  }
  return sw.ports.flatMap((p, i) => {
    const heard = p.macs.flatMap((m) => owner.get(mac(m)) ?? [])
    if (!heard.length || new Set(heard.map((h) => h.key)).size > 1) return []
    return [{ from: heard[0].key, wire: { kind: 'copper' as const, anchor: `nic:${heard[0].nic}`, to: sw.key, toName: sw.name, toAnchors: p.medium === 'sfp' ? [`sfp:${i + 1}`, `nic:${i + 1}`] : [`nic:${i + 1}`, `sfp:${i + 1}`], toPort: String(i + 1) } }]
  })
}
