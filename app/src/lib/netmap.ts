// Network map (Network → Map): the graph is built from what CMD already knows, not drawn by hand.
//   nodes — the internet, Cloudflare and ZeroTier (when their modules are on), every inventory device, every
//           container and VM;
//   links — inventory cables; switch ports that learned a known device (switch FDB, normal.hardware);
//           containers and VMs → the Proxmox server; ZeroTier → the gateway; the internet → the router.
// A device with no known link is tied to the first switch (or the router) as an assumed link, drawn dashed.
// Positions the user dragged are kept in node_positions; the rest get a layered default layout.
import { prisma } from '@/lib/prisma'
import { get } from '@/lib/collect/store'
import { loadInventory, moduleOn } from '@/lib/inventory'
import type { ProxmoxGuest } from '@/lib/proxmox'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'

export type NodeKind = 'internet' | 'cloud' | 'vpn' | 'router' | 'switch' | 'ap' | 'server' | 'storage' | 'pc' | 'other' | 'ct' | 'vm'
export interface MapNode { id: string; kind: NodeKind; label: string; sub: string; href: string | null; state: 'ok' | 'bad' | 'idle' | 'na'; x: number; y: number; pinned: boolean }
export interface MapLink { a: string; b: string; kind: 'cable' | 'port' | 'virtual' | 'uplink' | 'assumed'; label: string }
export interface NetMap { nodes: MapNode[]; links: MapLink[]; width: number; height: number }

const W = 1200
const COL_GAP = 210
const ROW_GAP = 64
const TIER: Record<NodeKind, number> = { internet: 0, cloud: 0, vpn: 0, router: 1, switch: 2, ap: 3, server: 3, storage: 3, pc: 3, other: 3, ct: 4, vm: 4 }
const ROLE_KIND: Record<string, NodeKind> = { router: 'router', switch: 'switch', ap: 'ap', server: 'server', storage: 'storage', pc: 'pc' }

export async function buildNetMap(): Promise<NetMap> {
  const site = loadInventory()
  const [devices, cables, saved] = await Promise.all([
    prisma.device.findMany({ where: { status: { not: 'decommissioned' } }, select: { id: true, slug: true, name: true, role: true, model: true } }),
    prisma.cable.findMany({ where: { status: 'connected' }, select: { label: true, a: { select: { name: true, device: { select: { slug: true } } } }, b: { select: { name: true, device: { select: { slug: true } } } } } }),
    prisma.nodePosition.findMany(),
  ])
  const guestsRaw = get<ProxmoxGuest[]>('normal.guests')?.data
  const guests = Array.isArray(guestsRaw) ? guestsRaw : []
  const hwRaw = get<HardwareSnapshot>('normal.hardware')?.data
  const hw = hwRaw && 'switches' in hwRaw ? hwRaw : null

  const nodes: Omit<MapNode, 'x' | 'y' | 'pinned'>[] = []
  const links: MapLink[] = []
  const has = (id: string) => nodes.some(n => n.id === id)
  const link = (a: string, b: string, kind: MapLink['kind'], label = '') => {
    if (a === b || !has(a) || !has(b)) return
    if (links.some(l => (l.a === a && l.b === b) || (l.a === b && l.b === a))) return
    links.push({ a, b, kind, label })
  }

  nodes.push({ id: 'internet', kind: 'internet', label: 'Internet', sub: '', href: null, state: 'na' })
  if (moduleOn('cloudflare', site)) nodes.push({ id: 'cloudflare', kind: 'cloud', label: 'Cloudflare', sub: 'DNS · proxy', href: '/network?tab=domain', state: 'na' })
  if (moduleOn('zerotier', site) && (site.external.zerotier.network || process.env.ZEROTIER_NETWORK_ID)) {
    nodes.push({ id: 'zerotier', kind: 'vpn', label: 'ZeroTier', sub: site.external.zerotier.network, href: '/network?tab=vpn', state: 'na' })
  }

  for (const d of devices) {
    nodes.push({ id: `dev:${d.slug}`, kind: ROLE_KIND[d.role] ?? 'other', label: d.name, sub: d.model ?? d.role, href: `/inventory/${d.id}`, state: 'na' })
  }
  // reachability of network devices (blackbox ping) and switches (SNMP)
  for (const n of hw?.net ?? []) {
    const node = nodes.find(x => x.id === `dev:${n.id}`)
    if (node && n.ok !== null) node.state = n.ok ? 'ok' : 'bad'
  }
  for (const s of hw?.switches ?? []) {
    const node = nodes.find(x => x.id === `dev:${s.key}`)
    if (node && s.up !== null) node.state = s.up ? 'ok' : 'bad'
  }

  for (const g of guests) {
    const kind: NodeKind = g.type === 'lxc' ? 'ct' : 'vm'
    nodes.push({ id: `vm:${g.vmid}`, kind, label: g.name, sub: `${kind === 'ct' ? 'CT' : 'VM'} ${g.vmid}`, href: `/infrastructure/${g.vmid}`, state: g.status === 'running' ? 'ok' : 'idle' })
  }

  for (const c of cables) link(`dev:${c.a.device.slug}`, `dev:${c.b.device.slug}`, 'cable', c.label ?? `${c.a.name} — ${c.b.name}`)
  for (const s of hw?.switches ?? []) {
    for (const p of s.ports) for (const peer of p.peers) link(`dev:${s.key}`, `dev:${peer}`, 'port', `port ${p.port}`)
  }
  const server = devices.find(d => d.role === 'server')
  if (server) for (const g of guests) link(`dev:${server.slug}`, `vm:${g.vmid}`, 'virtual')
  const router = devices.find(d => d.role === 'router')
  if (router) link('internet', `dev:${router.slug}`, 'uplink')
  if (has('cloudflare')) link('cloudflare', 'internet', 'uplink')
  if (has('zerotier')) link('zerotier', site.gateway.vmid ? `vm:${site.gateway.vmid}` : router ? `dev:${router.slug}` : 'internet', 'uplink', 'VPN')

  // devices without any link hang off the first switch, else the router — shown dashed as an assumption
  const sw = devices.find(d => d.role === 'switch')
  const hub = sw ? `dev:${sw.slug}` : router ? `dev:${router.slug}` : null
  if (sw && router) link(`dev:${router.slug}`, `dev:${sw.slug}`, 'assumed')
  for (const d of devices) {
    const id = `dev:${d.slug}`
    if (hub && !links.some(l => l.a === id || l.b === id)) link(hub, id, 'assumed')
  }

  // layout: saved positions win; the rest go into columns by tier, rows in order
  const pos = new Map(saved.map(p => [p.nodeId, p]))
  const rows = new Map<number, number>()
  const placed: MapNode[] = nodes.map(n => {
    const p = pos.get(n.id)
    const tier = TIER[n.kind]
    const row = rows.get(tier) ?? 0
    rows.set(tier, row + 1)
    return { ...n, x: p?.x ?? 90 + tier * COL_GAP + (tier === 4 ? Math.floor(row / 12) * 170 : 0), y: p?.y ?? 50 + (tier === 4 ? row % 12 : row) * ROW_GAP, pinned: !!p }
  })
  const height = Math.max(420, ...placed.map(n => n.y + 60))
  const width = Math.max(W, ...placed.map(n => n.x + 160))
  return { nodes: placed, links, width, height }
}

export async function saveNodePositions(list: { id: string; x: number; y: number }[]): Promise<void> {
  await prisma.$transaction(list.map(p => prisma.nodePosition.upsert({
    where: { nodeId: p.id }, update: { x: p.x, y: p.y }, create: { nodeId: p.id, x: p.x, y: p.y },
  })))
}

export async function resetNodePositions(): Promise<void> {
  await prisma.nodePosition.deleteMany()
}
