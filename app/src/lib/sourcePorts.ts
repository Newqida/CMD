// The ports of a switch a collector reads: what it said last, and the traffic of the last minutes from the store.
import { query } from '@/lib/collect/prom'
import { readSource } from '@/lib/sourceStore'
import { facePorts } from '@/lib/sourceReadings'

export interface PortRow { index: number; name: string; alias: string; up: boolean; off: boolean; mbps: number; rxBps: number | null; txBps: number | null; learned: number; medium?: 'rj45' | 'sfp'; vlan?: number; tagged?: number[]; poe?: 'off' | 'on' | 'feeding'; own?: boolean }

export async function switchPorts(id: string): Promise<PortRow[]> {
  const s = await readSource(id)
  if (!s?.switch) return []
  const rate = async (metric: string) => new Map(
    (await query(`rate(${metric}{cmd_source="${id}"}[3m])`).catch(() => [])).map((r) => [r.metric.ifindex, Number(r.value[1])]))
  const [rx, tx] = await Promise.all([rate('cmd_port_receive_bytes_total'), rate('cmd_port_transmit_bytes_total')])
  return facePorts(s.switch.ports).map((p) => ({
    index: p.index, name: p.name || String(p.index), alias: p.alias, up: p.up, off: !p.admin, mbps: p.up ? p.mbps : 0,
    rxBps: rx.get(String(p.index)) ?? null, txBps: tx.get(String(p.index)) ?? null,
    learned: s.switch?.learned[String(p.index)]?.length ?? 0, ...(p.medium ? { medium: p.medium } : {}),
    ...(p.vlan ? { vlan: p.vlan } : {}), ...(p.tagged ? { tagged: p.tagged } : {}), ...(p.poe ? { poe: p.poe } : {}), ...(p.own ? { own: true } : {}),
  }))
}
