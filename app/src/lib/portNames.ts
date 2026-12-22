// What a port is called in Inventory: `wan` and `lan1` … on a router, `eth1` … on a switch and on a server. The number is
// the one printed at the socket. Up to 1.8.2 every one of them was `port1`; `was` is that name, so that nothing is recorded
// twice and the old records can be renamed (lib/registry/discovery.ts).
import type { DeviceTemplate } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'

export interface ModelPort { n: number; name: string; was: string; kind: 'ethernet' | 'sfp' }

/** what is printed at the socket: "LAN1", "WAN", "2" */
function printed(tpl: DeviceTemplate): Map<number, string> {
  const out = new Map<number, string>(), l = faceLayout(tpl)
  for (const e of [...(l?.front ?? []), ...(l?.rear ?? [])]) {
    if (e.type !== 'nic' && e.type !== 'sfp') continue
    const count = Math.max(1, e.count ?? 1)
    for (let i = 0; i < count; i++) {
      const n = (e.first ?? 1) + i, text = e.names?.[i] ?? (count === 1 ? e.label : undefined)
      if (text && !out.has(n)) out.set(n, text)
    }
  }
  return out
}

/** The ports of a model as Inventory names them. A patch panel has the same number twice: `port1` in front, `rear1` behind. */
export function modelPorts(tpl: DeviceTemplate | undefined): ModelPort[] {
  if (!tpl || !(tpl.kind === 'switch' || tpl.kind === 'router' || tpl.kind === 'patch')) return []
  const sfp = new Set(tpl.sfp)
  const front = [...Array.from({ length: tpl.ports.count }, (_, i) => i + 1), ...tpl.sfp.filter((n) => n > tpl.ports.count)]
    .map((n) => ({ n, was: `port${n}`, kind: sfp.has(n) ? 'sfp' as const : 'ethernet' as const }))
  if (tpl.kind === 'patch') return [...front.map((p) => ({ ...p, name: p.was })), ...front.map((p) => ({ ...p, was: `rear${p.n}`, name: `rear${p.n}` }))]
  // a home router drawn as a switch says which of its ports is the WAN one by the caption of its uplinks
  const wan = tpl.kind === 'router' ? tpl.wan : /\bwan\b/i.test(tpl.uplinks.label) ? tpl.uplinks.ports : null
  if (!wan) return front.map((p) => ({ ...p, name: `eth${p.n}` }))
  const text = printed(tpl), wans = front.filter((p) => wan.includes(p.n))
  return front.map((p) => {
    const at = wans.indexOf(p)
    if (at >= 0) return { ...p, name: wans.length > 1 ? `wan${at + 1}` : 'wan' }
    return { ...p, name: `lan${/\blan\s*(\d+)/i.exec(text.get(p.n) ?? '')?.[1] ?? p.n}` }
  })
}

/** the socket a port name means on this model; null — the model does not say */
export const portNumber = (tpl: DeviceTemplate | undefined, name: string): number | null =>
  modelPorts(tpl).find((p) => p.name === name.trim().toLowerCase())?.n ?? null

/** the name of port n of a switch or a router that is read over the network, or whose model is not known */
export const portName = (tpl: DeviceTemplate | undefined, n: number): string => modelPorts(tpl).find((p) => p.n === n)?.name ?? `eth${n}`

export interface OldPort { id: number; name: string; mac: string | null }
/** The records of one device still called `port5` (or, on a server nobody reads, `Gb1`), with their new names. A name that
 *  is taken stays as it is. */
export function renames(role: string, tpl: DeviceTemplate | undefined, own: OldPort[]): { id: number; name: string }[] {
  const names = new Set(own.map((i) => i.name.toLowerCase()))
  const model = new Map(modelPorts(tpl).map((p) => [p.was, p.name]))
  const prefix = tpl?.kind === 'server' || tpl?.kind === 'tower' ? (tpl.back.nics.prefix || 'LAN').toLowerCase() : null
  return own.flatMap((i) => {
    const old = i.name.toLowerCase(), n = /^([a-z]+)(\d+)$/.exec(old)
    if (!n || role === 'patch') return []
    const to = model.get(old) ?? (n[1] === 'port' && role === 'switch' ? `eth${n[2]}` : n[1] === prefix && !i.mac ? `eth${n[2]}` : null)
    if (!to || to === old || names.has(to)) return []
    names.add(to)
    return [{ id: i.id, name: to }]
  })
}

/** The name of a server's port: `eth` and its place among the ports the system reports. A system that calls it ethN itself
 *  is believed. `taken` — the names the device has already. */
export function serverPortName(real: string, reported: string[], taken: ReadonlySet<string>): string {
  if (/^eth\d+$/.test(real) && !taken.has(real)) return real
  const at = [...new Set(reported)].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).indexOf(real)
  let n = at + 1 || 1
  while (taken.has(`eth${n}`)) n++
  return `eth${n}`
}
