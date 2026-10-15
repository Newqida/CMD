// Collectors for the /network tabs:
//   slow.security   — fail2ban (jails, settings, events, offenders) + the gateway firewall.
//   normal.netlinks — "who talks to whom": traffic per gateway network (gateway interfaces) and per CT/VM (pve-exporter).

import { query, lokiQuery, lokiLogs, type PromInstantResult } from '../prom'
import { loadInventory, gatewayInstance } from '@/lib/inventory'

const num = (r: PromInstantResult | undefined): number => {
  const v = Number(r?.value[1])
  return Number.isFinite(v) ? v : 0
}

// ── Security ─────────────────────────────────────────────────────────

export interface Jail {
  jail: string
  bannedNow: number
  bannedTotal: number
  failedNow: number
  failedTotal: number
  banTimeSec: number | null
  findTimeSec: number | null
  maxRetries: number | null
}
export interface SecurityEvent { ts: number; jail: string; action: string; ip: string; country: string; org: string }
export interface Offender { ip: string; country: string; org: string; count: number }

export interface SecuritySnapshot {
  fail2ban: {
    up: boolean
    jails: Jail[]
    events: SecurityEvent[]        // the latest, up to 12 over 7 days
    offenders7d: Offender[]        // top IPs by found/ban events over 7 days
    bans7d: number
  }
  firewall: {
    last24h: { event: string; count: number }[]   // in / fwd / ban / scan
    topBanned7d: Offender[]                       // banlisted IPs that kept knocking (DROP-BAN)
  }
}

function byJail(rows: PromInstantResult[]): Map<string, number> {
  return new Map(rows.map((r) => [r.metric.jail, num(r)]))
}

const offenders = (rows: PromInstantResult[]): Offender[] =>
  rows
    .map((r) => ({ ip: r.metric.ip ?? '?', country: r.metric.country ?? '', org: r.metric.org ?? '', count: num(r) }))
    .sort((a, b) => b.count - a.count)

export async function collectSecurity(): Promise<SecuritySnapshot> {
  const [up, bNow, bTot, fNow, fTot, banT, findT, retries, events, off7d, bans7d, fw24, banned7d] = await Promise.all([
    query('f2b_up'),
    query('f2b_jail_banned_current'),
    query('f2b_jail_banned_total'),
    query('f2b_jail_failed_current'),
    query('f2b_jail_failed_total'),
    query('f2b_config_jail_ban_time'),
    query('f2b_config_jail_find_time'),
    query('f2b_config_jail_max_retries'),
    lokiLogs('{job="gw_fail2ban"}', 12),
    lokiQuery('topk(8, sum by (ip, country, org) (count_over_time({job="gw_fail2ban", action=~"found|ban"}[7d])))'),
    lokiQuery('sum(count_over_time({job="gw_fail2ban", action="ban"}[7d]))'),
    lokiQuery('sum by (event) (count_over_time({job="gw_firewall"}[24h]))'),
    lokiQuery('topk(8, sum by (ip, country, org) (count_over_time({job="gw_firewall", event="ban"}[7d])))'),
  ])
  const m = { bNow: byJail(bNow), bTot: byJail(bTot), fNow: byJail(fNow), fTot: byJail(fTot), banT: byJail(banT), findT: byJail(findT), retries: byJail(retries) }
  const jailNames = Array.from(new Set([...Array.from(m.bNow.keys()), ...Array.from(m.banT.keys())])).sort()
  return {
    fail2ban: {
      up: num(up[0]) === 1,
      jails: jailNames.map((jail) => ({
        jail,
        bannedNow: m.bNow.get(jail) ?? 0,
        bannedTotal: m.bTot.get(jail) ?? 0,
        failedNow: m.fNow.get(jail) ?? 0,
        failedTotal: m.fTot.get(jail) ?? 0,
        banTimeSec: m.banT.get(jail) ?? null,
        findTimeSec: m.findT.get(jail) ?? null,
        maxRetries: m.retries.get(jail) ?? null,
      })),
      events: events.map((e) => ({
        ts: e.ts, jail: e.labels.jail ?? '', action: e.labels.action ?? '', ip: e.labels.ip ?? '',
        country: e.labels.country ?? '', org: e.labels.org ?? '',
      })),
      offenders7d: offenders(off7d),
      bans7d: num(bans7d[0]),
    },
    firewall: {
      last24h: fw24.map((r) => ({ event: r.metric.event ?? '?', count: num(r) })).sort((a, b) => b.count - a.count),
      topBanned7d: offenders(banned7d),
    },
  }
}

// ── Links: networks and containers/VMs ──────────────────────────────────────────────────

// gateway interfaces → networks: site.json → gateway.zones (network captions are in the UI, only ids here)

export interface NetGuest { vmid: number; name: string; running: boolean; vlan: number | null; ip: string | null; rxBps: number; txBps: number }
export interface NetZone {
  zone: string
  vlan: number | null
  device: string
  rxBps: number          // from the gateway's point of view: comes FROM this network
  txBps: number          // goes TO this network
  guests: NetGuest[]
}
export interface NetLinksSnapshot {
  zones: NetZone[]
  totalBps: number       // sum of rx+tx over all gateway interfaces / 2 (every packet crosses two interfaces)
  zerotierBps: number
  conntrack: { entries: number; limit: number } | null
}

export async function collectNetLinks(): Promise<NetLinksSnapshot> {
  const GW = `instance="${gatewayInstance()}"`
  const [rx, tx, grx, gtx, info, gup, ctE, ctL] = await Promise.all([
    query(`rate(node_network_receive_bytes_total{${GW},device!="lo"}[1m])`),
    query(`rate(node_network_transmit_bytes_total{${GW},device!="lo"}[1m])`),
    query('rate(pve_network_receive_bytes_total{id=~"lxc/.*|qemu/.*"}[1m])'),
    query('rate(pve_network_transmit_bytes_total{id=~"lxc/.*|qemu/.*"}[1m])'),
    query('pve_guest_info'),
    query('pve_up{id=~"lxc/.*|qemu/.*"}'),
    query(`node_nf_conntrack_entries{${GW}}`),
    query(`node_nf_conntrack_entries_limit{${GW}}`),
  ])
  const dev = (rows: PromInstantResult[]) => new Map(rows.map((r) => [r.metric.device, num(r)]))
  const byId = (rows: PromInstantResult[]) => new Map(rows.map((r) => [r.metric.id, num(r)]))
  const rxD = dev(rx), txD = dev(tx), gRx = byId(grx), gTx = byId(gtx), upBy = byId(gup)
  const inv = new Map(loadInventory().nodes.map((nd) => [nd.vmid, nd]))

  const guests: NetGuest[] = info.map((r) => {
    const vmid = Number(r.metric.id.split('/')[1])
    const nd = inv.get(vmid)
    return {
      vmid, name: r.metric.name ?? String(vmid), running: upBy.get(r.metric.id) === 1,
      vlan: nd?.vlan ?? null, ip: nd?.ip ?? null,
      // pve counts from the CT/VM's point of view: receive = the CT/VM received
      rxBps: gRx.get(r.metric.id) ?? 0, txBps: gTx.get(r.metric.id) ?? 0,
    }
  })

  const zones: NetZone[] = loadInventory().gateway.zones.map((z) => ({
    ...z,
    rxBps: rxD.get(z.device) ?? 0,
    txBps: txD.get(z.device) ?? 0,
    guests: guests
      .filter((g) => (z.vlan === null ? g.vlan === null && g.vmid !== 100 : g.vlan === z.vlan))
      .sort((a, b) => b.rxBps + b.txBps - (a.rxBps + a.txBps)),
  }))

  let zt = 0
  rxD.forEach((v, d) => { if (d.startsWith('zt')) zt += v + (txD.get(d) ?? 0) })
  const sum = zones.reduce((s, z) => s + z.rxBps + z.txBps, 0)
  return {
    zones,
    totalBps: sum / 2,
    zerotierBps: zt,
    conntrack: ctE.length && ctL.length ? { entries: num(ctE[0]), limit: num(ctL[0]) } : null,
  }
}
