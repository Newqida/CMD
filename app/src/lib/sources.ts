// Sources: what a site's collector reads over the network, and what is done with what it read.
//
//   a person types an address and a login on the site's page → the password is sealed to that site's collector
//   (lib/sourceSeal.ts) → the collector asks for its list, reads, and answers (agent/sources.go) → a Proxmox host
//   becomes a server like any other, with a snapshot, figures and guests; a switch becomes a device Inventory offers.
//
// The collector's word is trusted as far as its site goes and no further: it answers only for the sources given to
// it, and what it says never lands on a server that reports for itself.

import { mkdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { recordCollectedHost, type AgentIdentity } from '@/lib/agents'
import { writeMetrics } from '@/lib/collect/prom'
import { normalizeSnapshot, SNAPSHOTS_DIR } from '@/lib/registry/snapshot'
import { DEVICE_REPORTS_DIR, normalizeDevices, type ReportedDevice } from '@/lib/registry/deviceReport'
import { safeHost } from '@/lib/serverMetrics'
import { sealedFor, sealForCollector, sourcePublicKey } from '@/lib/sourceSeal'
import { dropSource, mergeReadings, readSource, writeSource, type StoredSource } from '@/lib/sourceStore'
import { exposition, facePorts, normalizeSwitch, pveMetrics, pveSnapshot, switchMetrics, type SourceSystem } from '@/lib/sourceReadings'

export const SOURCE_KINDS = ['proxmox', 'snmp'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export const SOURCE_STATUSES = ['waiting', 'ok', 'limited', 'wrong-login', 'no-answer', 'no-rights', 'needs-token', 'cert-changed', 'needs-secret', 'error'] as const
export const AUTH_PROTOCOLS = ['sha', 'sha256', 'md5'] as const

/** a collector that has not asked for this long is not there */
export const COLLECTOR_QUIET_MS = 3 * 60_000

export interface SourceInput {
  kind: SourceKind; name: string; address: string; username: string
  password: string; privPassword: string; authProtocol: string
}

const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$/
const PVE_USER = /^[^\s:/@!]{1,64}(@[A-Za-z][A-Za-z0-9._-]{1,31}(![A-Za-z][A-Za-z0-9._-]{1,63})?)?$/

export type AddressProblem = 'address' | 'address-local'

/** The address as it is kept — lower case, no scheme, no path: people paste what the browser shows. */
export function cleanAddress(raw: string): { address: string } | { problem: AddressProblem } {
  let v = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/[/#?].*$/, '')
  const m = /^(.*):(\d{1,5})$/.exec(v)
  let port = ''
  if (m) { v = m[1]; port = m[2]; if (Number(port) < 1 || Number(port) > 65535) return { problem: 'address' } }
  if (!HOST.test(v)) return { problem: 'address' }
  // something that looks like an IPv4 address has to be one
  if (/^[\d.]+$/.test(v) && !(v.split('.').length === 4 && v.split('.').every((x) => x !== '' && Number(x) <= 255))) return { problem: 'address' }
  // the collector itself and the link-local range are nobody's source (the agent refuses them as well)
  if (/^(localhost$|127\.|0\.|169\.254\.|2(2[4-9]|[3-5]\d)\.)/.test(v)) return { problem: 'address-local' }
  return { address: port ? `${v}:${port}` : v }
}

export type InputProblem = AddressProblem | 'kind' | 'username' | 'password' | 'password-short' | 'body'

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
/** a password is taken as typed: a space at its end may be part of it */
const asTyped = (v: unknown) => (typeof v === 'string' && v.length <= 256 ? v : '')

export function validSource(body: unknown): SourceInput | { problem: InputProblem } {
  if (!body || typeof body !== 'object') return { problem: 'body' }
  const o = body as Record<string, unknown>
  const kind = SOURCE_KINDS.find((k) => k === o.kind)
  if (!kind) return { problem: 'kind' }
  const a = cleanAddress(str(o.address, 300))
  if ('problem' in a) return a
  const username = str(o.username, 128)
  const password = asTyped(o.password), privPassword = asTyped(o.privPassword)
  if (kind === 'proxmox' && !PVE_USER.test(username)) return { problem: 'username' }
  if (kind === 'snmp' && username && !/^[\x21-\x7e]{1,32}$/.test(username)) return { problem: 'username' }
  if (!password) return { problem: 'password' }
  // SNMPv3 takes no pass phrase under eight characters, and a switch says nothing about why it stays silent
  if (kind === 'snmp' && username && (password.length < 8 || (privPassword && privPassword.length < 8))) return { problem: 'password-short' }
  const authProtocol = AUTH_PROTOCOLS.find((x) => x === o.authProtocol) ?? 'sha'
  return { kind, name: str(o.name, 64), address: a.address, username, password, privPassword, authProtocol }
}

// ── the person's end ──

export interface SourceCollectorRow { id: string; name: string; ready: boolean; online: boolean }

/** The collectors of a site. `ready` — it has told the hub its key, so a password can be sealed to it. */
export async function collectorsOf(siteId: number): Promise<SourceCollectorRow[]> {
  const list = await prisma.agent.findMany({
    where: { siteRefId: siteId, isCollector: true, revokedAt: null },
    select: { id: true, hostname: true, name: true, sourceKey: true, sourceSeenAt: true }, orderBy: { hostname: 'asc' },
  })
  return list.map((a) => ({
    id: a.id, name: a.name?.trim() || a.hostname, ready: sourcePublicKey(a.sourceKey) !== null,
    online: Boolean(a.sourceSeenAt && Date.now() - a.sourceSeenAt.getTime() < COLLECTOR_QUIET_MS),
  }))
}

export interface SourceRow {
  id: string; kind: SourceKind; name: string; address: string; username: string
  collector: string; collectorOnline: boolean
  status: string; detail: string | null; fingerprint: string | null; node: string | null
  checkedAt: string | null; lastOkAt: string | null
  /** the server's page, for a Proxmox host */
  href: string | null
  device: { name: string; vendor: string; model: string; serial: string; firmware: string } | null
  ports: { up: number; total: number } | null
}

export async function listSources(siteId: number): Promise<SourceRow[]> {
  const list = await prisma.source.findMany({
    where: { siteId }, orderBy: { createdAt: 'asc' },
    include: { collector: { select: { hostname: true, name: true, sourceKey: true, sourceSeenAt: true } } },
  })
  return Promise.all(list.map(async (s) => {
    const stored = s.kind === 'snmp' ? await readSource(s.id) : null
    const device = stored?.device ?? null
    const face = stored?.switch ? facePorts(stored.switch.ports) : null
    return {
      id: s.id, kind: s.kind as SourceKind, name: s.name || s.node || device?.name || s.address, address: s.address, username: s.username,
      collector: s.collector.name?.trim() || s.collector.hostname,
      collectorOnline: Boolean(s.collector.sourceSeenAt && Date.now() - s.collector.sourceSeenAt.getTime() < COLLECTOR_QUIET_MS),
      // a collector enrolled afresh has another key: it says so itself a moment later, the page need not wait for it
      status: s.collector.sourceKey && !sealedFor(s.secret, s.collector.sourceKey) ? 'needs-secret' : s.status,
      detail: s.detail, fingerprint: s.fingerprint, node: s.node,
      checkedAt: s.checkedAt?.toISOString() ?? null, lastOkAt: s.lastOkAt?.toISOString() ?? null,
      href: s.hostId ? `/servers/${s.hostId}` : null,
      device: device && { name: device.name, vendor: device.vendor, model: device.model, serial: device.serial, firmware: device.firmware },
      ports: face && { up: face.filter((p) => p.up).length, total: face.length },
    }
  }))
}

export type SaveResult = { ok: true; id: string } | { ok: false; reason: 'no-collector' | 'collector-old' | 'taken' | 'not-found' }

/** Stores a new source, or a known one with its login entered again. The password is sealed here and forgotten. */
export async function saveSource(siteId: number, input: SourceInput, opts: { id?: string; collectorId?: string; by: string }): Promise<SaveResult> {
  const existing = opts.id ? await prisma.source.findFirst({ where: { id: opts.id, siteId } }) : null
  if (opts.id && !existing) return { ok: false, reason: 'not-found' }
  const twin = await prisma.source.findUnique({ where: { siteId_kind_address: { siteId, kind: input.kind, address: input.address } }, select: { id: true } })
  if (twin && twin.id !== existing?.id) return { ok: false, reason: 'taken' }

  const all = await prisma.agent.findMany({
    where: { siteRefId: siteId, isCollector: true, revokedAt: null }, select: { id: true, sourceKey: true, sourceSeenAt: true },
    orderBy: { sourceSeenAt: { sort: 'desc', nulls: 'last' } },
  })
  const wanted = opts.collectorId ?? existing?.collectorId
  const collector = wanted ? all.find((a) => a.id === wanted) : all.find((a) => a.sourceKey) ?? all[0]
  if (!collector) return { ok: false, reason: 'no-collector' }
  if (!collector.sourceKey || !sourcePublicKey(collector.sourceKey)) return { ok: false, reason: 'collector-old' }

  // the id is part of the seal, so it has to exist before the row does
  const id = existing?.id ?? `s${randomBytes(12).toString('hex')}`
  const secret = sealForCollector({ password: input.password, privPassword: input.privPassword, authProtocol: input.authProtocol }, collector.sourceKey,
    { id, kind: input.kind, address: input.address, username: input.username })
  const data = {
    collectorId: collector.id, kind: input.kind, name: input.name || null, address: input.address, username: input.username, secret,
    status: 'waiting', detail: null, fingerprint: null,
  }
  if (existing) {
    await prisma.source.update({ where: { id }, data: { ...data, rev: { increment: 1 } } })
    // another address may be another machine: what was read before is not its
    if (existing.address !== input.address || existing.kind !== input.kind) await forget(id, existing.hostId, siteId)
  } else {
    await prisma.source.create({ data: { id, siteId, createdBy: opts.by.slice(0, 64), ...data } })
  }
  return { ok: true, id }
}

export async function deleteSource(siteId: number, id: string): Promise<boolean> {
  const s = await prisma.source.findFirst({ where: { id, siteId }, select: { id: true, kind: true, hostId: true, collector: { select: { id: true, siteRefId: true } } } })
  if (!s) return false
  await forget(id, s.hostId, siteId)
  await prisma.source.delete({ where: { id } })
  // a switch that is no longer read is no longer offered either
  if (s.kind === 'snmp') await reportDevices(s.collector)
  return true
}

/** Drops what was read, and the server that existed only because of it. Its device in Inventory stays: a person
 *  accepted that one, and the iron did not go anywhere. */
async function forget(id: string, hostId: string | null, siteId: number): Promise<void> {
  await dropSource(id)
  await prisma.source.update({ where: { id }, data: { hostId: null, node: null, lastOkAt: null } })
  if (!hostId) return
  const others = await prisma.source.count({ where: { hostId, id: { not: id } } })
  const host = await prisma.agent.findUnique({ where: { id: hostId }, select: { hostname: true, tokenHash: true, collectorId: true, siteRefId: true } })
  if (others || !host || host.tokenHash || !host.collectorId || host.siteRefId !== siteId) return
  await prisma.agent.delete({ where: { id: hostId } })
  await rm(join(SNAPSHOTS_DIR, `${host.hostname}.json`), { force: true })
}

// ── the collector's end ──

export interface HandedSource { id: string; kind: string; address: string; username: string; secret: string; rev: number }

/** What this collector is to read. */
export async function sourcesFor(agentId: string): Promise<HandedSource[]> {
  const list = await prisma.source.findMany({
    where: { collectorId: agentId }, orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, address: true, username: true, secret: true, rev: true },
  })
  return list.map((s) => ({ ...s, secret: s.secret ?? '' }))
}

export async function noteCollectorKey(agentId: string, publicKey: string): Promise<void> {
  await prisma.agent.update({ where: { id: agentId }, data: { sourceKey: publicKey, sourceSeenAt: new Date() } })
}

interface Result {
  id?: unknown; rev?: unknown; status?: unknown; detail?: unknown; fingerprint?: unknown; node?: unknown
  readings?: unknown; system?: unknown; switch?: unknown
}
const NODE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/

/** Takes the answers of one round. One that cannot be used costs itself, never the others. */
export async function takeResults(agent: AgentIdentity, results: unknown): Promise<void> {
  if (!Array.isArray(results) || results.length === 0) return
  let devices = false
  for (const r of results.slice(0, 200) as Result[]) {
    try {
      devices = (await takeOne(agent, r)) || devices
    } catch (e) {
      logger.warn({ audit: 'agent-sources', agent: agent.id, source: String(r?.id).slice(0, 40), error: (e as Error).message }, 'a source answer could not be taken')
    }
  }
  if (devices) await reportDevices(agent)
}

/** true — a switch was among them, and the device report has to be written again */
async function takeOne(agent: AgentIdentity, r: Result): Promise<boolean> {
  const id = str(r?.id, 40)
  // its own sources only, and only an answer to the login that is stored now
  const src = id ? await prisma.source.findFirst({ where: { id, collectorId: agent.id } }) : null
  if (!src || Number(r.rev) !== src.rev) return false
  const now = Date.now()
  const status = SOURCE_STATUSES.find((s) => s === r.status) ?? 'error'
  const good = status === 'ok' || status === 'limited'
  const note = {
    status, detail: str(r.detail, 300) || null, checkedAt: new Date(now),
    ...(good ? { lastOkAt: new Date(now) } : {}),
    ...(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(str(r.fingerprint, 95)) ? { fingerprint: str(r.fingerprint, 95) } : {}),
  }
  if (!good) {
    await prisma.source.update({ where: { id }, data: note })
    return false
  }
  const old = await readSource(id)
  if (src.kind === 'snmp') {
    const sw = normalizeSwitch(r.switch)
    const device = normalizeDevices([(r.switch as { device?: unknown } | undefined)?.device])?.[0]
    if (!sw || !device) throw new Error('not a switch report')
    device.address = src.address
    await writeSource(id, {
      at: new Date(now).toISOString(), readings: {}, device,
      switch: { uptime: sw.uptime, ports: sw.ports, learned: sw.learned ?? old?.switch?.learned ?? {} },
    })
    await prisma.source.update({ where: { id }, data: note })
    await store(exposition(switchMetrics(sw.ports, sw.uptime), { cmd_source: id, cmd_agent: agent.id }, now))
    return true
  }

  const node = str(r.node, 63)
  if (!NODE.test(node)) throw new Error('no node name')
  const fresh = r.readings && typeof r.readings === 'object' && !Array.isArray(r.readings) ? r.readings as Record<string, unknown> : {}
  const readings = mergeReadings(src.node === node ? old?.readings ?? {} : {}, fresh, now)
  await writeSource(id, { at: new Date(now).toISOString(), readings })
  const host = await hostOf(agent, src.siteId, node, readings, now, r.system as SourceSystem | undefined)
  await prisma.source.update({ where: { id }, data: { ...note, node, hostId: host.id } })
  // a server that reports for itself has its own figures, better ones, under the same name
  if (host.mine) await store(exposition(pveMetrics(readings, node, now), { cmd_host: safeHost(node), cmd_agent: agent.id }, now))
  return false
}

/** The server this Proxmox is in the list of servers: made on the first answer, or the one that is there already. */
async function hostOf(agent: AgentIdentity, siteId: number, node: string, readings: StoredSource['readings'], now: number, system?: SourceSystem): Promise<{ id: string | null; mine: boolean }> {
  const snap = normalizeSnapshot(pveSnapshot(readings, node, now, system))
  if (!snap) throw new Error('no usable snapshot')
  const row = await recordCollectedHost({ collector: { id: agent.id, site: agent.site, siteRefId: agent.siteRefId }, hostname: snap.host.hostname, os: snap.host.os })
  if ('ok' in row) {
    // it reports for itself. In the same site it may still lend its page the guests and the disks read here
    const own = await prisma.agent.findUnique({ where: { hostname: snap.host.hostname }, select: { id: true, siteRefId: true } })
    return { id: own && own.siteRefId === siteId ? own.id : null, mine: false }
  }
  await mkdir(SNAPSHOTS_DIR, { recursive: true })
  await writeFile(join(SNAPSHOTS_DIR, `${snap.host.hostname}.json`), JSON.stringify(snap), 'utf-8')
  return { id: row.id, mine: true }
}

/** All switches of this collector, in the file Inventory's discovery reads (lib/registry/deviceReport.ts). Beside the
 *  report of `cmd-agent collect`, not over it: the two lists are made by different hands. */
async function reportDevices(agent: { id: string; siteRefId: number | null }): Promise<void> {
  const list = await prisma.source.findMany({ where: { collectorId: agent.id, kind: 'snmp', lastOkAt: { not: null } }, select: { id: true } })
  const devices: ReportedDevice[] = []
  for (const s of list) {
    const d = (await readSource(s.id))?.device
    if (d) devices.push(d)
  }
  await mkdir(DEVICE_REPORTS_DIR, { recursive: true })
  await writeFile(join(DEVICE_REPORTS_DIR, `${agent.id}-sources.json`), JSON.stringify({
    capturedAt: new Date().toISOString(), collector: agent.id, siteId: agent.siteRefId, devices,
  }), 'utf-8')
}

let metricsFailed = 0
async function store(lines: string): Promise<void> {
  try {
    await writeMetrics(lines)
  } catch (e) {
    // no history is not a reason to lose the reading; said once an hour rather than every half minute
    if (Date.now() - metricsFailed > 3600_000) {
      metricsFailed = Date.now()
      logger.warn({ audit: 'agent-sources', error: (e as Error).message }, 'figures of a source could not be stored')
    }
  }
}
