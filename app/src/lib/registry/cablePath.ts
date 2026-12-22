// A cable that ends in a patch panel does not end there: what comes in at the front of port 5 goes out at its back.
// Follows the connection through every panel on the way and says what is really at the other end. Pure.

/** the other side of a panel's port: `port5` ↔ `rear5`; null — not a panel port */
export function otherSide(name: string): string | null {
  const m = /^(port|rear)\s*(\d+)$/i.exec(name.trim())
  return m ? `${m[1].toLowerCase() === 'port' ? 'rear' : 'port'}${m[2]}` : null
}

export interface PathPort { id: number; name: string; device: { id: number; name: string; role: string } }
export interface PathCable { aInterfaceId: number; bInterfaceId: number }

/** The ports after `from` in order: the far end of its cable, then, for every panel, its other side and the far end of
 *  the cable there. Empty — no cable. */
export function pathFrom(from: number, ports: PathPort[], cables: PathCable[]): PathPort[] {
  const byId = new Map(ports.map((p) => [p.id, p]))
  const far = new Map(cables.flatMap((c) => [[c.aInterfaceId, c.bInterfaceId], [c.bInterfaceId, c.aInterfaceId]] as [number, number][]))
  const out: PathPort[] = []
  const seen = new Set([from])
  let at: number | undefined = from
  while (at !== undefined) {
    const next = far.get(at)
    const end = next === undefined || seen.has(next) ? undefined : byId.get(next)
    if (!end) break
    seen.add(end.id); out.push(end)
    if (end.device.role !== 'patch') break
    const side = otherSide(end.name)
    const through = side ? ports.find((p) => p.device.id === end.device.id && p.name.toLowerCase() === side) : undefined
    if (!through || seen.has(through.id)) break
    seen.add(through.id); out.push(through)
    at = through.id
  }
  return out
}
