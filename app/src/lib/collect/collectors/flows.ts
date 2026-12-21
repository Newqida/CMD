// normal.flows — "who → whom → which port" through the gateway.
// Source: flow-exporter on the gateway (conntrack → node_exporter textfile), metrics cmd_flow_*.
// Only what passes the gateway is visible: between networks, to the internet and to the gateway itself.
// External addresses are folded into "internet" (who exactly — in Loki gw_nginx).

import { query, type PromInstantResult } from '../prom'
import { loadInventory, ipInCidr, type Inventory } from '@/lib/inventory'

export type EndpointKind = 'guest' | 'gateway' | 'host' | 'device' | 'lan' | 'zerotier' | 'internet'

export interface Endpoint {
  id: string             // IP or "internet"
  kind: EndpointKind
  name: string           // CT/VM / device name; for lan/zerotier — the IP itself
  vmid: number | null
  vlan: number | null    // null — the main LAN or not applicable
  /** the page of this endpoint when it is not /infrastructure/<vmid> (a guest of another server) */
  href?: string
}

export interface Flow {
  src: string
  dst: string
  dport: string          // number, "high" (ephemeral) or "-" (icmp)
  proto: string
  outBps: number         // src → dst
  inBps: number          // reply dst → src
  conns: number
}

export interface FlowsSnapshot {
  up: boolean
  flows: Flow[]                          // active, by traffic descending (up to 80)
  endpoints: Record<string, Endpoint>
  totalBps: number
  conntrackEntries: number | null
}

// Who is who by address — from the site description (inventory.json + site.json), no addresses in the code.
function vlanOf(ip: string, inv: Inventory): number | null {
  const v = inv.vlans.find((x) => x.id !== 0 && ipInCidr(ip, x.subnet))
  return v ? v.id : null
}

export function resolveEndpoint(id: string, inv = loadInventory()): Endpoint {
  if (id === 'internet') return { id, kind: 'internet', name: 'Internet', vmid: null, vlan: null }
  if (inv.gateway.ips.includes(id)) {
    const gw = inv.nodes.find((x) => x.vmid === inv.gateway.vmid)
    return { id, kind: 'gateway', name: gw?.name ?? 'gateway', vmid: inv.gateway.vmid || null, vlan: vlanOf(id, inv) }
  }
  if (id === inv.host.ip) return { id, kind: 'host', name: inv.host.name, vmid: null, vlan: null }
  const node = inv.nodes.find((x) => x.ip === id)
  if (node) return { id, kind: 'guest', name: node.name, vmid: node.vmid, vlan: node.vlan }
  const dev = inv.devices.find((d) => d.ip === id)
  if (dev) return { id, kind: 'device', name: dev.name, vmid: null, vlan: null }
  if (inv.external.zerotier.network && ipInCidr(id, inv.external.zerotier.network)) return { id, kind: 'zerotier', name: id, vmid: null, vlan: null }
  return { id, kind: 'lan', name: id, vmid: null, vlan: vlanOf(id, inv) }
}

const num = (r: PromInstantResult | undefined): number => {
  const v = Number(r?.value[1])
  return Number.isFinite(v) ? v : 0
}

export async function collectFlows(): Promise<FlowsSnapshot> {
  const [rates, conns, up, entries] = await Promise.all([
    query('sum by (src, dst, dport, proto, dir) (rate(cmd_flow_bytes_total[2m])) > 0'),
    query('cmd_flow_connections'),
    query('cmd_flow_exporter_up'),
    query('cmd_flow_conntrack_entries'),
  ])
  if (up.length === 0) throw new Error('flow-exporter: no cmd_flow_* metrics (is flow-exporter.service running on the gateway?)')

  const key = (m: Record<string, string>) => `${m.src}|${m.dst}|${m.dport}|${m.proto}`
  const map = new Map<string, Flow>()
  const ensure = (m: Record<string, string>): Flow => {
    const k = key(m)
    let f = map.get(k)
    if (!f) {
      f = { src: m.src, dst: m.dst, dport: m.dport, proto: m.proto, outBps: 0, inBps: 0, conns: 0 }
      map.set(k, f)
    }
    return f
  }
  for (const r of rates) {
    const f = ensure(r.metric)
    if (r.metric.dir === 'out') f.outBps = num(r)
    else f.inBps = num(r)
  }
  for (const r of conns) {
    const f = map.get(key(r.metric))
    if (f) f.conns = num(r)
  }

  const flows = Array.from(map.values())
    .sort((a, b) => b.outBps + b.inBps - (a.outBps + a.inBps))
    .slice(0, 80)
  const inv = loadInventory()
  const endpoints: Record<string, Endpoint> = {}
  for (const f of flows) {
    if (!endpoints[f.src]) endpoints[f.src] = resolveEndpoint(f.src, inv)
    if (!endpoints[f.dst]) endpoints[f.dst] = resolveEndpoint(f.dst, inv)
  }
  return {
    up: num(up[0]) === 1,
    flows,
    endpoints,
    totalBps: flows.reduce((s, f) => s + f.outBps + f.inBps, 0),
    conntrackEntries: entries.length ? num(entries[0]) : null,
  }
}
