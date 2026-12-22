// Which socket on the front of a switch has a link. A switch counts ports, the drawing has sockets, and the two are not
// the same: a dual-personality port (25 and 26 of a ProCurve 2626) is one port with a copper jack and a fibre cage, and
// only one of the two carries the link. The switch says which where it can (agent/sources_snmp.go: MAU-MIB); where it
// does not, the copper one is shown, because that is the one no module has to be bought for, and the tooltip says so.
import type { DeviceTemplate } from '@/lib/devices'
import { faceLayout } from '@/lib/face/auto'

export type Medium = 'rj45' | 'sfp'
export interface SaidPort { up: boolean | null; medium?: Medium; lost?: boolean; warn?: boolean; activity?: number }
export interface Sockets { nic: Set<number>; sfp: Set<number> }

/** the numbers of the sockets a model has, copper and cages */
export function socketsOf(tpl: DeviceTemplate | undefined): Sockets {
  const out: Sockets = { nic: new Set(), sfp: new Set() }
  const l = tpl ? faceLayout(tpl) : null
  for (const e of [...(l?.front ?? []), ...(l?.rear ?? [])]) {
    if ((e.type !== 'nic' && e.type !== 'sfp') || e.variant === 'punch') continue
    for (let i = 0; i < Math.max(1, e.count ?? 1); i++) out[e.type].add((e.first ?? 1) + i)
  }
  return out
}

/** both a jack and a cage under one number */
export const isDual = (n: number, s: Sockets) => s.nic.has(n) && s.sfp.has(n)

/** the socket of port n, by its anchor on the drawing */
export function socketOf(n: number, medium: Medium | undefined, s: Sockets): string {
  if (isDual(n, s)) return medium === 'sfp' ? `sfp:${n}` : `nic:${n}`
  return s.sfp.has(n) ? `sfp:${n}` : `nic:${n}`
}

/** What lights on the drawing: each port in its own socket, the other half of a dual port dark. */
export function socketStates(ports: { n: number; port: SaidPort }[], s: Sockets): Record<string, Omit<SaidPort, 'medium'>> {
  const out: Record<string, Omit<SaidPort, 'medium'>> = {}
  for (const { n, port } of ports) {
    const { medium, ...state } = port
    if (isDual(n, s)) { out[`nic:${n}`] = { up: false }; out[`sfp:${n}`] = { up: false } }
    out[socketOf(n, medium, s)] = state
  }
  return out
}
