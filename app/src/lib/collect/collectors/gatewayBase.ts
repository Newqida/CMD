// The gateway, whatever it runs: what can be read from any Linux gateway with node_exporter
// (CPU, load, uptime, conntrack, traffic per interface with the zone names from site.json → gateway.zones)
// plus which known tools are found on it — so the Dashboard shows blocks only for what really exists:
//   proxy      — nginx, Traefik, HAProxy, Caddy (their Prometheus exporters)
//   protection — fail2ban, CrowdSec
//   firewall   — iptables through CMD's cc-firewall-cmd (an SSH key for it is mounted)
//   vpn        — WireGuard (exporter or wg* interfaces), ZeroTier (zt* interfaces)

import { existsSync } from 'node:fs'
import { query } from '../prom'
import { gatewayInstance, loadInventory } from '@/lib/inventory'

export interface GatewayBase {
  name: string
  instance: string
  cpuPct: number | null
  load1: number | null
  cores: number | null
  uptimeSec: number | null
  conntrack: { entries: number; limit: number } | null
  ifaces: { device: string; zone: string; up: boolean; rxBps: number; txBps: number }[]
  found: { proxy: string[]; protection: string[]; firewall: string[]; vpn: string[] }
}

const num = (rows: { value: [number, string] }[]) => (rows.length ? Number(rows[0].value[1]) : null)

// exporter metric → the tool it means
const PROBES: { metric: string; group: keyof GatewayBase['found']; name: string }[] = [
  { metric: 'nginx_up', group: 'proxy', name: 'nginx' },
  { metric: 'traefik_config_reloads_total', group: 'proxy', name: 'Traefik' },
  { metric: 'haproxy_process_nbproc', group: 'proxy', name: 'HAProxy' },
  { metric: 'caddy_http_requests_total', group: 'proxy', name: 'Caddy' },
  { metric: 'f2b_up', group: 'protection', name: 'fail2ban' },
  { metric: 'cs_info', group: 'protection', name: 'CrowdSec' },
  { metric: 'wireguard_peer_last_handshake_seconds', group: 'vpn', name: 'WireGuard' },
]

export async function collectGatewayBase(): Promise<GatewayBase | null> {
  const inv = loadInventory()
  const instance = gatewayInstance(inv)
  if (!instance) return null
  const sel = `instance="${instance}"`
  const [cpu, load, cores, boot, now, ctE, ctL, rx, tx, up, ...found] = await Promise.all([
    query(`100 - avg(rate(node_cpu_seconds_total{${sel},mode="idle"}[2m])) * 100`),
    query(`node_load1{${sel}}`),
    query(`count(node_cpu_seconds_total{${sel},mode="idle"})`),
    query(`node_boot_time_seconds{${sel}}`),
    query(`node_time_seconds{${sel}}`),
    query(`node_nf_conntrack_entries{${sel}}`),
    query(`node_nf_conntrack_entries_limit{${sel}}`),
    query(`rate(node_network_receive_bytes_total{${sel},device!="lo"}[2m])`),
    query(`rate(node_network_transmit_bytes_total{${sel},device!="lo"}[2m])`),
    query(`node_network_up{${sel},device!="lo"}`),
    ...PROBES.map((p) => query(`count(${p.metric})`).catch(() => [])),
  ])
  const zones = new Map((inv.gateway.zones ?? []).map((z) => [z.device, z.zone]))
  const by = (rows: typeof rx) => new Map(rows.map((r) => [r.metric.device ?? '', Number(r.value[1]) || 0]))
  const rxM = by(rx), txM = by(tx), upM = by(up)
  const devices = Array.from(new Set([...Array.from(rxM.keys()), ...Array.from(upM.keys())])).filter(Boolean)
  const ifaces = devices.map((d) => ({ device: d, zone: zones.get(d) ?? '', up: (upM.get(d) ?? 1) === 1, rxBps: rxM.get(d) ?? 0, txBps: txM.get(d) ?? 0 }))
    .sort((a, b) => Number(!!b.zone) - Number(!!a.zone) || a.device.localeCompare(b.device, undefined, { numeric: true }))

  const res: GatewayBase['found'] = { proxy: [], protection: [], firewall: [], vpn: [] }
  PROBES.forEach((p, i) => { if ((num(found[i] as typeof rx) ?? 0) > 0) res[p.group].push(p.name) })
  if (existsSync('/firewall-key/id_ed25519') && inv.gateway.sshHost) res.firewall.push('iptables · cc-firewall-cmd')
  if (!res.vpn.includes('WireGuard') && devices.some((d) => d.startsWith('wg'))) res.vpn.push('WireGuard')
  if (devices.some((d) => d.startsWith('zt'))) res.vpn.push('ZeroTier')

  const b = num(boot), n = num(now)
  const ce = num(ctE), cl = num(ctL)
  return {
    name: inv.devices.find((d) => d.kind === 'gateway')?.name || inv.nodes.find((x) => x.vmid === inv.gateway.vmid)?.name || instance,
    instance,
    cpuPct: num(cpu), load1: num(load), cores: num(cores),
    uptimeSec: b && n ? n - b : null,
    conntrack: ce !== null && cl ? { entries: ce, limit: cl } : null,
    ifaces,
    found: res,
  }
}
