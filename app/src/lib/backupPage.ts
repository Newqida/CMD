// What the Backups page shows one person: only the hosts they may see (lib/access.ts), and of the plans only whether
// they may change them.

import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { accessOf, canControlSite, canSeeSite, UNRESTRICTED, type Access } from '@/lib/access'
import { dayIn, slots } from '@/lib/backupTime'
import { hostsSeen, HUB, ownBackupsOn } from '@/lib/backupPlans'

export interface CopyRow { id: string; name: string; storage: string; size: number; at: number; own: boolean; protected: boolean; gone: boolean }
export interface MachineRow { key: string; host: string; hostName: string; vmid: number | null; name: string; type: 'lxc' | 'qemu' | 'db'; copies: CopyRow[] }
export interface DayRow { copies: number; machines: number; size: number; failed: number }
export interface RunRow { id: string; planId: string | null; kind: string; host: string; vmid: number | null; guest: string | null; state: string; detail: string | null; size: number | null; removed: number; at: number; ended: number | null; collector: string }
export interface PlanRow { id: string; kind: 'guests' | 'database'; hostId: string; hostName: string; enabled: boolean; vmids: number[]; storage: string; mode: string; days: number[]; at: string; tz: string; keep: number; next: number; mayEdit: boolean }
export interface HostRow { id: string; name: string; collector: string; mayControl: boolean; guests: { vmid: number; name: string; type: 'lxc' | 'qemu' }[]; storages: { name: string; free: number | null }[] }
export interface BackupsPage { on: boolean; mayManage: boolean; hosts: HostRow[]; machines: MachineRow[]; days: Record<string, DayRow>; plans: PlanRow[]; runs: RunRow[] }

export interface Viewer { access: Access; admin: boolean; name: string }
export async function viewer(): Promise<Viewer> {
  const s = await getServerSession(authOptions)
  // nobody signed in is demo mode (requireReader): they see what this installation shows everyone
  return s?.user?.id
    ? { access: await accessOf(s.user.id), admin: Boolean(s.user.role && hasRole(s.user.role, 'admin')), name: s.user.name ?? s.user.id }
    : { access: UNRESTRICTED, admin: false, name: '' }
}

/** The Proxmox of the installation itself and its database are everybody's to see, and a whole admin's to act on. */
const mayTouch = (v: Viewer, host: string, siteId: number | null) => v.admin && (host === HUB ? v.access.unrestricted : canControlSite(v.access, siteId))

/** May this person make, change or start a plan for this host (null — the hub's own Proxmox or its database)? */
export async function mayPlan(v: Viewer, hostId: string | null): Promise<boolean> {
  if (!hostId) return mayTouch(v, HUB, null)
  const a = await prisma.agent.findUnique({ where: { id: hostId }, select: { siteRefId: true, revokedAt: true } })
  return Boolean(a && !a.revokedAt && mayTouch(v, hostId, a.siteRefId))
}

/** `where` for the rows of the hosts this person sees; null in hostId is the hub's own. */
async function visible(v: Viewer) {
  const agents = await prisma.agent.findMany({ where: { revokedAt: null }, select: { id: true, siteRefId: true, name: true, hostname: true } })
  const mine = agents.filter((a) => canSeeSite(v.access, a.siteRefId))
  return { names: new Map(mine.map((a) => [a.id, a.name?.trim() || a.hostname])), where: { OR: [{ hostId: null }, { hostId: { in: mine.map((a) => a.id) } }] } }
}

const YEAR_MS = 372 * 86_400_000

export async function backupsPage(v: Viewer, tz: string): Promise<BackupsPage> {
  const now = Date.now(), { names, where } = await visible(v)
  const since = new Date(now - YEAR_MS)
  const [on, copies, bad, plans, runs] = await Promise.all([
    ownBackupsOn(),
    prisma.backupCopy.findMany({ where: { AND: [where, { OR: [{ goneAt: null }, { madeAt: { gt: since } }] }] }, orderBy: { madeAt: 'desc' } }),
    prisma.backupRun.findMany({ where: { AND: [where, { state: { in: ['failed', 'missed'] }, createdAt: { gt: since } }] }, select: { createdAt: true } }),
    prisma.backupPlan.findMany({ where, orderBy: { createdAt: 'asc' } }),
    prisma.backupRun.findMany({ where, orderBy: { createdAt: 'desc' }, take: 60 }),
  ])
  const hosts = hostsSeen().filter((h) => h.id === HUB || names.has(h.id))
  const hostName = (id: string | null) => (id ? names.get(id) : hosts.find((h) => h.id === HUB)?.name) ?? ''

  const machines = new Map<string, MachineRow>()
  for (const h of hosts) for (const g of h.guests) machines.set(`${h.id}|${g.vmid}`, { key: `${h.id}|${g.vmid}`, host: h.id, hostName: h.name, vmid: g.vmid, name: g.name, type: g.type, copies: [] })
  const days: Record<string, DayRow> = {}, who = new Map<string, Set<string>>()
  const day = (at: Date) => (days[dayIn(at.getTime(), tz)] ??= { copies: 0, machines: 0, size: 0, failed: 0 })
  for (const c of copies) {
    const key = c.kind === 'pg-dump' ? 'db' : `${c.hostId ?? HUB}|${c.vmid ?? '?'}`
    const d = day(c.madeAt), k = dayIn(c.madeAt.getTime(), tz)
    d.copies++
    d.size += Number(c.size)
    who.set(k, (who.get(k) ?? new Set()).add(key))
    if (c.goneAt) continue
    let m = machines.get(key)
    if (!m) machines.set(key, m = { key, host: c.hostId ?? HUB, hostName: hostName(c.hostId), vmid: c.vmid, name: c.guest ?? (c.vmid ? `VMID ${c.vmid}` : ''), type: c.kind === 'pg-dump' ? 'db' : c.name.includes('qemu') || c.name.includes('/vm/') ? 'qemu' : 'lxc', copies: [] })
    m.copies.push(copyRow(c))
  }
  for (const [k, s] of who) days[k].machines = s.size
  for (const r of bad) day(r.createdAt).failed++

  const site = new Map(hosts.map((h) => [h.id, h.siteId]))
  return {
    on, mayManage: mayTouch(v, HUB, null), days,
    machines: [...machines.values()].sort((a, b) => Number(b.type === 'db') - Number(a.type === 'db') || Number(b.copies.length > 0) - Number(a.copies.length > 0) || a.name.localeCompare(b.name)),
    hosts: hosts.map((h) => ({ id: h.id, name: h.name, collector: h.collector, guests: h.guests, storages: h.storages, mayControl: mayTouch(v, h.id, h.siteId) })),
    plans: plans.map((p) => ({
      id: p.id, kind: p.kind === 'database' ? 'database' : 'guests', hostId: p.hostId ?? HUB, hostName: hostName(p.hostId), enabled: p.enabled, vmids: p.vmids, storage: p.storage, mode: p.mode,
      days: p.days, at: p.at, tz: p.tz, keep: p.keep, next: slots(p, now).next, mayEdit: mayTouch(v, p.hostId ?? HUB, site.get(p.hostId ?? HUB) ?? null),
    })),
    runs: runs.map((r) => ({
      id: r.id, planId: r.planId, kind: r.kind, host: hostName(r.hostId), vmid: r.vmid, guest: r.guest, state: r.state, detail: r.detail, size: r.size === null ? null : Number(r.size), removed: r.removed,
      at: r.createdAt.getTime(), ended: r.finishedAt?.getTime() ?? null, collector: hosts.find((h) => h.id === r.hostId)?.collector ?? '',
    })),
  }
}

const copyRow = (c: { id: string; name: string; storage: string; size: bigint; madeAt: Date; own: boolean; protected: boolean; goneAt: Date | null }): CopyRow =>
  ({ id: c.id, name: c.name.split('/').pop() ?? c.name, storage: c.storage, size: Number(c.size), at: c.madeAt.getTime(), own: c.own, protected: c.protected, gone: c.goneAt !== null })

/** Every copy made on one day, the ones since removed too, by machine. */
export async function copiesOfDay(v: Viewer, day: string, tz: string): Promise<Record<string, CopyRow[]>> {
  const noon = Date.parse(`${day}T12:00:00Z`), { where } = await visible(v)
  const near = await prisma.backupCopy.findMany({ where: { AND: [where, { madeAt: { gt: new Date(noon - 36 * 3600_000), lt: new Date(noon + 36 * 3600_000) } }] }, orderBy: { madeAt: 'desc' } })
  const out: Record<string, CopyRow[]> = {}
  for (const c of near) if (dayIn(c.madeAt.getTime(), tz) === day) (out[c.kind === 'pg-dump' ? 'db' : `${c.hostId ?? HUB}|${c.vmid ?? '?'}`] ??= []).push(copyRow(c))
  return out
}
