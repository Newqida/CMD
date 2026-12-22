// CMD's own backups: plans an admin makes on the Backups page, and nothing at all until the switch there is turned on.
//
//   a plan is due → one run per guest, one at a time on every host → the copy is an ordinary Proxmox backup (vzdump)
//   on a storage of that host. A host this installation or its tunnel reaches is asked by the hub itself; one that a
//   site's collector reads is asked by the collector, if the administrator of that machine allowed it (agent/backups.go).
//
// Nothing CMD did not make is ever removed: a copy carries the mark of its plan, and only copies with the mark of the
// plan that just ran are counted against its number to keep. Proxmox's own tidying is turned off for these runs.

import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { readdir, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import type { BackupPlan, BackupRun, Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { slots, validZone } from '@/lib/backupTime'
import { hasCredentials, listBackupContent, listGuests, listStorages, type PveTarget } from '@/lib/proxmox'
import { powerTarget } from '@/lib/proxmoxPower'
import { remoteTarget } from '@/lib/pveRemote'

const SWITCH_KEY = 'ownBackups'
const DUMPS_DIR = process.env.PG_BACKUP_DIR ?? '/backups'
/** how late a plan may still start: the hub was off at two in the night — it does not start copying at noon */
const LATE_MS = 2 * 3600_000
/** a run nobody took for this long is given up */
const WAIT_MS = 12 * 3600_000
const SYNC_MS = 60_000
const PENDING = ['queued', 'running', 'not-allowed', 'old']
export const HUB = 'hub'

export async function ownBackupsOn(): Promise<boolean> {
  return (await prisma.appSetting.findUnique({ where: { key: SWITCH_KEY } }))?.value === 'true'
}

export async function setOwnBackups(on: boolean, by: string): Promise<void> {
  const now = new Date()
  await prisma.appSetting.upsert({ where: { key: SWITCH_KEY }, update: { value: String(on), updatedBy: by }, create: { key: SWITCH_KEY, value: String(on), updatedBy: by } })
  // what was due while it was off is not made up for
  if (on) await prisma.backupPlan.updateMany({ data: { slotAt: now } })
  else await cancelWaiting({})
}

/** A copy that is being made is left to finish; one that has not begun is not begun. */
const cancelWaiting = (where: Prisma.BackupRunWhereInput) =>
  prisma.backupRun.updateMany({ where: { ...where, state: { in: ['queued', 'not-allowed', 'old'] }, task: null }, data: { state: 'cancelled', finishedAt: new Date() } })

// ---- the hosts and what is on them ----------------------------------------------------------------------------------

export interface HostSeen {
  /** the server's id, or `hub` for the Proxmox of this installation */
  id: string; name: string; siteId: number | null
  guests: { vmid: number; name: string; type: 'lxc' | 'qemu' }[]
  storages: { name: string; free: number | null }[]
  /** the source whose collector does the work; null — the hub does */
  sourceId: string | null; collector: string
}
interface Seen { hosts: HostSeen[]; at: number; busy?: Promise<void> }
const G = globalThis as unknown as { __cmdBackupHosts?: Seen; __cmdDump?: string }
const seen = (G.__cmdBackupHosts ??= { hosts: [], at: 0 })
export const hostsSeen = (): HostSeen[] => seen.hosts

interface Found { kind: string; hostId: string | null; vmid: number | null; guest: string | null; storage: string; name: string; size: number; madeAt: number; own: boolean; protected: boolean }
export const markOf = (planId: string): string => `[CMD ${planId.slice(-6)}]`
export const isOwn = (notes: unknown): boolean => typeof notes === 'string' && /^\[CMD [a-z0-9]{6,12}\]/.test(notes)
const copyId = (c: Found) => createHash('sha1').update([c.kind, c.name, c.madeAt, c.size].join('|')).digest('hex')

async function targetOf(hostId: string | null): Promise<{ target: PveTarget; collector?: string } | null> {
  if (!hostId) return hasCredentials() ? { target: powerTarget() } : null
  const r = await remoteTarget(hostId)
  return r.ok ? { target: r.target, collector: r.collector } : null
}

async function look(h: { id: string | null; name: string; siteId: number | null }, found: Found[], read: Set<string>): Promise<HostSeen | null> {
  const own = !h.id
  const t = own ? null : await targetOf(h.id)
  if (!own && !t) return null
  const target = t?.target
  const [guests, storages] = await Promise.all([listGuests(target), listStorages(target)])
  const names = new Map(guests.map((g) => [g.vmid, g.name]))
  const { copies, storages: told } = await listBackupContent(target)
  for (const s of told) read.add(`${h.id ?? HUB}|${s}`)
  for (const c of copies) {
    found.push({
      kind: 'vzdump', hostId: h.id, vmid: c.vmid ?? null, guest: names.get(c.vmid ?? -1) ?? null, storage: c.volid.split(':')[0], name: c.volid,
      size: Number(c.size) || 0, madeAt: c.ctime, own: isOwn(c.notes), protected: Number(c.protected) === 1,
    })
  }
  const source = t?.collector ? await prisma.source.findFirst({ where: { hostId: h.id, kind: 'proxmox' }, orderBy: { lastOkAt: { sort: 'desc', nulls: 'last' } }, select: { id: true } }) : null
  return {
    id: h.id ?? HUB, name: h.name, siteId: h.siteId, sourceId: source?.id ?? null, collector: t?.collector ?? '',
    guests: guests.map((g) => ({ vmid: g.vmid, name: g.name, type: g.type })).sort((a, b) => a.vmid - b.vmid),
    storages: storages.filter((s) => s.content?.split(',').includes('backup')).map((s) => ({ name: s.storage, free: s.avail ?? null })),
  }
}

async function dumps(): Promise<Found[] | null> {
  try {
    const files = (await readdir(DUMPS_DIR)).filter((f) => f.endsWith('.sql.gz'))
    return await Promise.all(files.map(async (name) => {
      const st = await stat(join(DUMPS_DIR, name))
      return { kind: 'pg-dump', hostId: null, vmid: null, guest: null, storage: '', name, size: st.size, madeAt: Math.floor(st.mtimeMs / 1000), own: true, protected: false }
    }))
  } catch { return null }   // the folder is not there: nothing is known about the dumps
}

/** Reads the copies on every host and remembers them, the gone ones too: a year of them is what the calendar shows. */
async function sync(): Promise<void> {
  const rows = await prisma.agent.findMany({
    where: { revokedAt: null, OR: [{ platform: { enabled: true } }, { readFrom: { some: { kind: 'proxmox', node: { not: null } } } }] },
    select: { id: true, hostname: true, name: true, siteRefId: true }, orderBy: { enrolledAt: 'asc' },
  })
  const list = [
    ...(hasCredentials() ? [{ id: null, name: process.env.PROXMOX_NODE || 'Proxmox', siteId: null }] : []),
    ...rows.map((r) => ({ id: r.id, name: r.name?.trim() || r.hostname, siteId: r.siteRefId })),
  ]
  const found: Found[] = [], read = new Set<string>()
  const before = new Map(seen.hosts.map((h) => [h.id, h]))
  const hosts = await Promise.all(list.map((h) => look(h, found, read).catch((e: Error) => {
    logger.debug({ audit: 'backups', host: h.name, error: e.message }, 'a Proxmox host was not read')
    return before.get(h.id ?? HUB) ?? null   // it did not answer this time; what it has is still so
  })))
  seen.hosts = hosts.filter((h): h is HostSeen => h !== null)
  const pg = await dumps()
  if (pg) { found.push(...pg); read.add(`${HUB}|`) }

  // the same copy on a storage two hosts share belongs to the one that has the guest
  const has = new Set(seen.hosts.flatMap((h) => h.guests.map((g) => `${h.id}|${g.vmid}`)))
  const byId = new Map<string, Found>()
  for (const c of found) {
    const id = copyId(c)
    if (!byId.has(id) || has.has(`${c.hostId ?? HUB}|${c.vmid}`)) byId.set(id, c)
  }
  const known = new Map((await prisma.backupCopy.findMany({ where: { goneAt: null }, select: { id: true, hostId: true, storage: true, guest: true, protected: true, own: true } })).map((c) => [c.id, c]))
  for (const [id, c] of byId) {
    const k = known.get(id)
    if (k && k.hostId === c.hostId && k.protected === c.protected && k.own === c.own && (!c.guest || k.guest === c.guest)) continue
    const data = { ...c, guest: c.guest ?? k?.guest ?? null, size: BigInt(c.size), madeAt: new Date(c.madeAt * 1000), goneAt: null }
    await prisma.backupCopy.upsert({ where: { id }, create: { id, ...data }, update: data })
  }
  // gone only from a storage that did answer
  const gone = [...known.values()].filter((k) => !byId.has(k.id) && read.has(`${k.hostId ?? HUB}|${k.storage}`)).map((k) => k.id)
  if (gone.length) await prisma.backupCopy.updateMany({ where: { id: { in: gone } }, data: { goneAt: new Date() } })
  const old = new Date(Date.now() - 400 * 86_400_000)
  await prisma.backupCopy.deleteMany({ where: { goneAt: { not: null }, madeAt: { lt: old } } })
  await prisma.backupRun.deleteMany({ where: { createdAt: { lt: old } } })
}

export async function syncBackups(force = false): Promise<void> {
  if (seen.busy) return seen.busy
  if (!force && Date.now() - seen.at < SYNC_MS) return
  seen.busy = sync().then(() => { seen.at = Date.now() }).finally(() => { seen.busy = undefined })
  return seen.busy
}

// ---- plans ----------------------------------------------------------------------------------------------------------

export interface PlanInput { kind: 'guests' | 'database'; hostId: string | null; enabled: boolean; vmids: number[]; storage: string; mode: string; days: number[]; at: string; tz: string; keep: number }

export function validPlan(v: unknown): PlanInput | null {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const kind = o.kind === 'database' ? 'database' : o.kind === 'guests' ? 'guests' : null
  const whole = (x: unknown, min: number, max: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min && x <= max
  const days = Array.isArray(o.days) ? [...new Set(o.days)].filter((d): d is number => whole(d, 1, 7)).sort() : []
  if (!kind || !days.length || typeof o.at !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(o.at) || !validZone(o.tz) || !whole(o.keep, 1, 365)) return null
  const base = { kind, enabled: o.enabled !== false, days, at: o.at, tz: o.tz, keep: o.keep } as const
  if (kind === 'database') return { ...base, hostId: null, vmids: [], storage: '', mode: 'snapshot' }
  const vmids = Array.isArray(o.vmids) ? [...new Set(o.vmids)] : null
  if (!vmids || vmids.length > 500 || !vmids.every((x): x is number => whole(x, 100, 999_999_999))) return null
  if (typeof o.storage !== 'string' || !/^[A-Za-z][A-Za-z0-9._-]{0,99}$/.test(o.storage) || !['snapshot', 'suspend', 'stop'].includes(String(o.mode))) return null
  if (typeof o.hostId !== 'string' || !/^[a-z0-9]{3,40}$/.test(o.hostId)) return null
  return { ...base, hostId: o.hostId === HUB ? null : o.hostId, vmids, storage: o.storage, mode: String(o.mode) }
}

/** The number of dumps to keep, where the button and the timer on the hypervisor find it too (scripts/backup.sh). */
async function tellDumps(): Promise<void> {
  const p = await prisma.backupPlan.findFirst({ where: { kind: 'database', enabled: true }, orderBy: { keep: 'desc' }, select: { keep: true } })
  if (p) await writeFile(join(DUMPS_DIR, '.keep'), `${p.keep}\n`).catch(() => { /* the folder is not there, and so are no dumps */ })
}

export async function savePlan(input: PlanInput, by: string, id?: string): Promise<BackupPlan> {
  // a time earlier today is not made up for: it begins with the next one
  const data = { ...input, slotAt: new Date() }
  const plan = id ? await prisma.backupPlan.update({ where: { id }, data }) : await prisma.backupPlan.create({ data: { ...data, createdBy: by } })
  if (id) await cancelWaiting({ planId: id })
  await tellDumps()
  return plan
}

export async function deletePlan(id: string): Promise<void> {
  await cancelWaiting({ planId: id })
  await prisma.backupPlan.delete({ where: { id } })
}

/** One run for every guest of a plan. What the plan is still busy with is not asked for twice. */
export async function startPlan(plan: BackupPlan, by: string | null): Promise<number> {
  const base = { planId: plan.id, kind: plan.kind, hostId: plan.hostId, storage: plan.storage, mode: plan.mode, keep: plan.keep, by }
  const busy = new Set((await prisma.backupRun.findMany({ where: { planId: plan.id, state: { in: PENDING } }, select: { vmid: true } })).map((r) => r.vmid))
  if (plan.kind === 'database') {
    if (!busy.has(null)) await prisma.backupRun.create({ data: base })
    return busy.has(null) ? 0 : 1
  }
  const host = seen.hosts.find((h) => h.id === (plan.hostId ?? HUB))
  const names = new Map(host?.guests.map((g) => [g.vmid, g.name]))
  const failed = (detail: string, vmid?: number) => ({ ...base, vmid, state: 'failed', detail, finishedAt: new Date() })
  if (!host) {
    await prisma.backupRun.create({ data: failed('host-silent') })
    return 0
  }
  const wanted = (plan.vmids.length ? plan.vmids : host.guests.map((g) => g.vmid)).filter((v) => !busy.has(v))
  await prisma.backupRun.createMany({
    data: wanted.map((vmid) => (names.has(vmid) ? { ...base, vmid, guest: names.get(vmid), sourceId: host.sourceId } : failed('no-guest', vmid))),
  })
  return wanted.filter((v) => names.has(v)).length
}

// ---- carrying them out ----------------------------------------------------------------------------------------------

const finish = async (id: string, state: 'ok' | 'failed' | 'missed', more: Prisma.BackupRunUpdateInput = {}) => {
  await prisma.backupRun.updateMany({ where: { id, finishedAt: null }, data: { ...more, state, finishedAt: new Date() } as Prisma.BackupRunUpdateManyMutationInput })
  seen.at = 0   // the new copy is looked for at once
}
const short = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)

function refusal(e: unknown): string {
  const r = (e as { response?: { status?: number; data?: { message?: string; errors?: Record<string, string> } } }).response
  if (r?.status === 403) return 'no-rights'
  return short(r ? [r.data?.message, ...Object.entries(r.data?.errors ?? {}).map(([k, v]) => `${k}: ${v}`)].filter(Boolean).join(' ') || `HTTP ${r.status}` : (e as Error).message)
}

/** Of the copies this plan made of this guest, newest first: those past the number to keep. Protected ones stay. */
export function tooMany<T extends { notes?: string; protected?: number | boolean; ctime: number }>(copies: T[], planId: string, keep: number): T[] {
  return copies.filter((c) => !Number(c.protected) && c.notes?.startsWith(markOf(planId))).sort((a, b) => b.ctime - a.ctime).slice(Math.max(1, keep))
}

/** One step of a run the hub does itself; the same steps as agent/backups.go. */
async function step(run: BackupRun, t: PveTarget): Promise<void> {
  if (!run.planId || !run.vmid) return finish(run.id, 'failed', { detail: 'the plan is gone' })
  const at = `/nodes/${t.node}`
  if (!run.task) {
    let task = ''
    try {
      const form = new URLSearchParams({ vmid: String(run.vmid), storage: run.storage, mode: run.mode, compress: 'zstd', remove: '0', 'notes-template': `${markOf(run.planId)} {{guestname}}` })
      task = String((await t.http.post(`${at}/vzdump`, form)).data?.data ?? '')
    } catch (e) { return finish(run.id, 'failed', { detail: refusal(e) }) }
    if (!task.startsWith('UPID:')) return finish(run.id, 'failed', { detail: 'Proxmox did not say which task it started' })
    await prisma.backupRun.update({ where: { id: run.id }, data: { state: 'running', task, handedAt: new Date() } })
    return
  }
  const st = (await t.http.get(`${at}/tasks/${encodeURIComponent(run.task)}/status`)).data?.data as { status?: string; exitstatus?: string; starttime?: number }
  if (st?.status !== 'stopped') return
  const exit = st.exitstatus ?? ''
  if (exit !== 'OK' && !exit.startsWith('WARNINGS')) return finish(run.id, 'failed', { detail: short(exit) || 'the task ended without a word' })
  const store = `${at}/storage/${run.storage}/content`
  const copies = (((await t.http.get(store, { params: { content: 'backup', vmid: run.vmid } })).data?.data ?? []) as { volid: string; vmid?: number; ctime: number; size: number; notes?: string; protected?: number }[])
    .filter((c) => c.vmid === run.vmid).sort((a, b) => b.ctime - a.ctime)
  const fresh = copies[0] && copies[0].ctime >= (st.starttime ?? 0) - 5 ? copies[0] : null
  let removed = 0, detail = exit === 'OK' ? null : short(exit)
  // nothing old goes before the new one is seen in its place
  for (const c of fresh ? tooMany(copies, run.planId, run.keep) : []) {
    try { await t.http.delete(`${store}/${encodeURIComponent(c.volid)}`); removed++ } catch (e) { detail = `an old copy was not removed: ${refusal(e)}`; break }
  }
  await finish(run.id, 'ok', { removed, detail, size: fresh ? BigInt(fresh.size) : null })
}

/** The dump is a child of this process: it is waited for here, and one interrupted by a restart is called failed. */
async function dump(run: BackupRun): Promise<void> {
  if (G.__cmdDump === run.id) return
  if (run.task) return finish(run.id, 'failed', { detail: 'CMD was restarted meanwhile' })
  G.__cmdDump = run.id
  await prisma.backupRun.update({ where: { id: run.id }, data: { state: 'running', task: 'dump', handedAt: new Date() } })
  let out = ''
  const p = spawn('/app/scripts/backup.sh', [], { env: { ...process.env, KEEP_LAST: String(run.keep) }, timeout: 600_000 })
  const hear = (b: Buffer) => { out = (out + b.toString()).slice(-2000) }
  p.stdout.on('data', hear)
  p.stderr.on('data', hear)
  const done = (ok: boolean) => {
    if (G.__cmdDump !== run.id) return
    G.__cmdDump = undefined
    finish(run.id, ok ? 'ok' : 'failed', { detail: ok ? null : short(out.trim().split('\n').slice(-3).join(' ')) || 'the dump did not start' })
      .catch((e: Error) => logger.error({ audit: 'backups', error: e.message }, 'the end of a dump could not be written down'))
  }
  p.on('error', (e) => { out += e.message; done(false) })
  p.on('close', (code) => done(code === 0))
}

export interface BackupTick { pending: number; finished: string | null }

/** Every fifteen seconds (lib/collect): what is due is queued, and every host does the next step of its one copy. */
export async function backupTick(): Promise<BackupTick> {
  await syncBackups().catch((e: Error) => logger.warn({ audit: 'backups', error: e.message }, 'the list of copies could not be read'))
  const now = Date.now()
  if (await ownBackupsOn()) {
    for (const plan of await prisma.backupPlan.findMany({ where: { enabled: true } })) {
      const { last } = slots(plan, now)
      if (last <= plan.slotAt.getTime()) continue
      // taken once, also when two processes look at the same moment
      const mine = await prisma.backupPlan.updateMany({ where: { id: plan.id, slotAt: plan.slotAt }, data: { slotAt: new Date(last) } })
      if (!mine.count) continue
      if (now - last > LATE_MS) await prisma.backupRun.create({ data: { planId: plan.id, kind: plan.kind, hostId: plan.hostId, storage: plan.storage, keep: plan.keep, state: 'missed', detail: 'hub-off', createdAt: new Date(last), finishedAt: new Date() } })
      else await startPlan(plan, null)
    }
  }
  const pending = await prisma.backupRun.findMany({ where: { state: { in: PENDING } }, orderBy: [{ createdAt: 'asc' }, { vmid: 'asc' }] })
  const busy = new Set<string>()
  await Promise.all(pending.map(async (run) => {
    if (!run.task && now - run.createdAt.getTime() > WAIT_MS) return finish(run.id, 'missed', { detail: run.state === 'queued' ? 'nobody-took' : run.state })
    if (run.sourceId) return
    const who = run.kind === 'database' ? 'database' : run.hostId ?? HUB
    if (busy.has(who)) return
    busy.add(who)
    try {
      if (run.kind === 'database') return await dump(run)
      const t = await targetOf(run.hostId)
      if (t && !t.collector) await step(run, t.target)
    } catch (e) {
      // the host does not answer just now; the task there goes on, and is asked about again
      logger.debug({ audit: 'backups', run: run.id, error: (e as Error).message }, 'a backup could not be looked at')
    }
  }))
  const last = await prisma.backupRun.findFirst({ where: { finishedAt: { not: null } }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } })
  return { pending: pending.length, finished: last?.finishedAt?.toISOString() ?? null }
}

// ---- through a collector --------------------------------------------------------------------------------------------

export interface BackupWish { id: string; plan: string; vmid: number; storage: string; mode: string; keep: number; task: string }

/** The one copy each of these sources is to make now, or is making (agent/backups.go). */
export async function backupWishes(sourceIds: string[]): Promise<Map<string, BackupWish>> {
  const out = new Map<string, BackupWish>()
  if (!sourceIds.length) return out
  const runs = await prisma.backupRun.findMany({ where: { sourceId: { in: sourceIds }, state: { in: PENDING } }, orderBy: [{ createdAt: 'asc' }, { vmid: 'asc' }] })
  // the one already started goes on being told about, whatever else has been queued since
  for (const r of [...runs.filter((x) => x.task), ...runs.filter((x) => !x.task)]) {
    if (!r.sourceId || !r.vmid || !r.planId || out.has(r.sourceId)) continue
    out.set(r.sourceId, { id: r.id, plan: r.planId.slice(-6), vmid: r.vmid, storage: r.storage, mode: r.mode, keep: r.keep, task: r.task ?? '' })
    if (!r.handedAt) await prisma.backupRun.update({ where: { id: r.id }, data: { handedAt: new Date() } })
  }
  return out
}

export async function takeBackupReport(sourceId: string, v: unknown): Promise<void> {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  if (typeof o.id !== 'string') {
    // it was told about a copy a while ago and says nothing: an agent that does not know how
    await prisma.backupRun.updateMany({ where: { sourceId, state: 'queued', task: null, handedAt: { lt: new Date(Date.now() - 60_000) } }, data: { state: 'old' } })
    return
  }
  const run = await prisma.backupRun.findFirst({ where: { id: o.id, sourceId, state: { in: PENDING } } })
  if (!run) return
  const task = typeof o.task === 'string' && o.task.startsWith('UPID:') ? o.task.slice(0, 200) : run.task
  const whole = (x: unknown) => (typeof x === 'number' && Number.isSafeInteger(x) && x > 0 ? x : 0)
  if (o.state === 'ok' || o.state === 'failed') {
    return finish(run.id, o.state, { task, detail: short(o.detail) || null, removed: whole(o.removed), size: whole(o.size) ? BigInt(whole(o.size)) : null })
  }
  const state = o.state === 'running' ? 'running' : o.state === 'not-allowed' ? 'not-allowed' : null
  if (state && (state !== run.state || task !== run.task)) await prisma.backupRun.update({ where: { id: run.id }, data: { state, task } })
}
