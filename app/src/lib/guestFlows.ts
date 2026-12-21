import { query, type PromInstantResult } from '@/lib/collect/prom'
import type { Endpoint } from '@/lib/collect/collectors/flows'
import type { GuestFlow } from '@/app/api/infrastructure/guest/[vmid]/route'

// "Where it goes / who comes to it" for one CT/VM: what the gateway's flow-exporter counted (cmd_flow_bytes_total,
// read by the hub's own scrape or brought by a collector's exporter source). Shared by the guests of this
// installation and the guests of a server read by a collector.

const num = (r: PromInstantResult | undefined): number => {
  const v = Number(r?.value[1])
  return Number.isFinite(v) ? v : 0
}

export function buildFlows(now: PromInstantResult[], day: PromInstantResult[], peerLabel: 'src' | 'dst', resolve: (ip: string) => Endpoint): GuestFlow[] {
  const map = new Map<string, GuestFlow>()
  const ensure = (m: Record<string, string>): GuestFlow => {
    const k = `${m[peerLabel]}|${m.dport}|${m.proto}`
    let f = map.get(k)
    if (!f) {
      f = { peer: resolve(m[peerLabel]), dport: m.dport, proto: m.proto, nowBps: 0, bytes24h: 0, sentBytes24h: 0, recvBytes24h: 0 }
      map.set(k, f)
    }
    return f
  }
  for (const r of day) {
    const f = ensure(r.metric)
    const v = num(r)
    f.bytes24h += v
    if (r.metric.dir === 'out') f.sentBytes24h += v
    else f.recvBytes24h += v
  }
  for (const r of now) ensure(r.metric).nowBps += num(r)
  return Array.from(map.values())
    .filter((f) => f.bytes24h > 1024 || f.nowBps > 1)
    .sort((a, b) => b.bytes24h - a.bytes24h)
    .slice(0, 25)
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
const isIp = (s: string) => IPV4.test(s) && s.split('.').every((x) => Number(x) <= 255)

/** The static IPv4 addresses a guest's config gives: `ip=` of a container's netN, `ip=` of a VM's ipconfigN
 *  (cloud-init). A VM that sets its address inside has none here. */
export function guestIps(cfg: Record<string, unknown> | null | undefined): string[] {
  const out: string[] = []
  for (const [k, v] of Object.entries(cfg ?? {})) {
    if (!/^(net|ipconfig)\d+$/.test(k) || typeof v !== 'string') continue
    for (const part of v.split(',')) {
      const m = /^ip=([\d.]+)(?:\/\d+)?$/.exec(part.trim())
      if (m && isIp(m[1]) && !out.includes(m[1])) out.push(m[1])
    }
  }
  return out
}

/** Both directions of one guest, now and over a day; nothing at all when no flow-exporter is counted anywhere. */
export async function flowsOf(ips: string[], resolve: (ip: string) => Endpoint): Promise<{ outbound: GuestFlow[]; inbound: GuestFlow[]; any: boolean }> {
  const ok = ips.filter(isIp)
  if (!ok.length) return { outbound: [], inbound: [], any: false }
  const re = ok.map((ip) => ip.replace(/\./g, '\\\\.')).join('|')
  const q = (sel: string, win: string, fn: 'rate' | 'increase') =>
    query(`sum by (src, dst, dport, proto, dir) (${fn}(cmd_flow_bytes_total{${sel}=~"${re}"}[${win}])) > 0`).catch(() => [] as PromInstantResult[])
  const [outNow, outDay, inNow, inDay] = await Promise.all([q('src', '2m', 'rate'), q('src', '24h', 'increase'), q('dst', '2m', 'rate'), q('dst', '24h', 'increase')])
  return { outbound: buildFlows(outNow, outDay, 'dst', resolve), inbound: buildFlows(inNow, inDay, 'src', resolve), any: outDay.length + inDay.length > 0 }
}
