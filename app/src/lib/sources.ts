// Sources: what a site's collector reads over the network, and what is done with what it read.
//
//   a person types an address and a login on the site's page → the password is sealed to that site's collector
//   (lib/sourceSeal.ts) → the collector asks for its list, reads, and answers (agent/sources.go) → a Proxmox host
//   becomes a server like any other, with a snapshot, figures and guests; a switch becomes a device Inventory offers;
//   a management controller lends its sensors to the server it sits in.
//
// The collector's word is trusted as far as its site goes and no further: it answers only for the sources given to
// it, and what it says never lands on a server that reports for itself.

import { mkdir, rm } from 'fs/promises'
import { writeWhole } from '@/lib/wholeFile'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { prisma } from '@/lib/prisma'
import { logger } from '@/lib/logger'
import { recordCollectedHost, type AgentIdentity } from '@/lib/agents'
import { query, writeMetrics } from '@/lib/collect/prom'
import { backupWishes, takeBackupReport, type BackupWish } from '@/lib/backupPlans'
import { fanWish, normalizeFans } from '@/lib/fanControl'
import { diskMetrics, normalizeDisks } from '@/lib/diskReadings'
import { bmcDisksFile, normalizeParts, normalizeSnapshot, readSnapshots, SNAPSHOTS_DIR } from '@/lib/registry/snapshot'
import { DEVICE_REPORTS_DIR, normalizeDevices, type ReportedDevice } from '@/lib/registry/deviceReport'
import { safeHost } from '@/lib/serverMetrics'
import { sealedFor, sealForCollector, sourcePublicKey } from '@/lib/sourceSeal'
import { mayRest, turnOnIfOff } from '@/lib/serverPower'
import { takeTaskReport, taskWishes, type Wishes } from '@/lib/sourceTasks'
import { dropSource, mergeReadings, readSource, writeSource, type StoredSource } from '@/lib/sourceStore'
import {
  bmcMetrics, exporterLines, exposition, facePorts, netRate, normalizeBmc, normalizeHostFigures, normalizeSwitch, PVE_EXPORT, guestMetrics, pveMetrics, pveNetCounters, pveSnapshot, switchMetrics,
  type NetCounters, type NetRate, type SourceSystem,
} from '@/lib/sourceReadings'

/** how the address of a machine's own controller begins */
export const LOCAL = 'local:'
export const SOURCE_KINDS = ['proxmox', 'snmp', 'bmc', 'exporter'] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]
export const SOURCE_STATUSES = ['waiting', 'ok', 'limited', 'wrong-login', 'no-answer', 'no-rights', 'needs-token', 'cert-changed', 'needs-secret', 'error'] as const
export const AUTH_PROTOCOLS = ['sha', 'sha256', 'md5'] as const

/** a collector that has not asked for this long is not there */
export const COLLECTOR_QUIET_MS = 3 * 60_000

export interface SourceInput {
  kind: SourceKind; name: string; address: string; username: string
  password: string; privPassword: string; authProtocol: string
  /** bmc: the server it sits in */
  hostId: string
  /** snmp v2c: a community that may change ports; empty — CMD only reads */
  writePassword: string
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
  if (/^(local(host)?$|127\.|0\.|169\.254\.|2(2[4-9]|[3-5]\d)\.)/.test(v)) return { problem: 'address-local' }
  return { address: port ? `${v}:${port}` : v }
}

export type InputProblem = AddressProblem | 'kind' | 'username' | 'password' | 'password-short' | 'host' | 'body'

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
  // an exporter is read without a login: its address is all there is to it
  if (kind === 'exporter') return { kind, name: str(o.name, 64), address: a.address, username: '', password: '', privPassword: '', authProtocol: 'sha', hostId: '', writePassword: '' }
  const username = str(o.username, 128)
  const password = asTyped(o.password), privPassword = asTyped(o.privPassword)
  // SNMPv3 has one user for both; without one the community for writing stands beside the one for reading
  const writePassword = kind === 'snmp' && !username ? asTyped(o.writePassword) : ''
  if (kind === 'proxmox' && !PVE_USER.test(username)) return { problem: 'username' }
  if (kind === 'snmp' && username && !/^[\x21-\x7e]{1,32}$/.test(username)) return { problem: 'username' }
  if (kind === 'bmc' && !/^[\x21-\x7e]{1,64}$/.test(username)) return { problem: 'username' }
  if (!password) return { problem: 'password' }
  // SNMPv3 takes no pass phrase under eight characters, and a switch says nothing about why it stays silent
  if (kind === 'snmp' && username && (password.length < 8 || (privPassword && privPassword.length < 8))) return { problem: 'password-short' }
  const authProtocol = AUTH_PROTOCOLS.find((x) => x === o.authProtocol) ?? 'sha'
  // nothing in a controller's answer says for certain which of the site's servers it sits in: a person does
  const hostId = kind === 'bmc' ? str(o.hostId, 40) : ''
  if (kind === 'bmc' && !hostId) return { problem: 'host' }
  return { kind, name: str(o.name, 64), address: a.address, username, password, privPassword, authProtocol, hostId, writePassword }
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

/** The servers of a site a controller may belong to: iron, not a container or a VM. */
export async function hostsOf(siteId: number): Promise<{ id: string; name: string }[]> {
  const [agents, snaps] = await Promise.all([
    prisma.agent.findMany({ where: { siteRefId: siteId, revokedAt: null }, select: { id: true, hostname: true, name: true }, orderBy: { hostname: 'asc' } }),
    readSnapshots(),
  ])
  const virt = new Set(snaps.filter((s) => s.host.virt).map((s) => s.host.hostname))
  return agents.filter((a) => !virt.has(a.hostname)).map((a) => ({ id: a.id, name: a.name?.trim() || a.hostname }))
}

export interface SourceRow {
  id: string; kind: SourceKind; name: string; address: string; username: string
  /** an exporter: CMD's samples on its last page */
  metrics: number | null
  collector: string; collectorOnline: boolean
  status: string; detail: string | null; fingerprint: string | null; node: string | null
  checkedAt: string | null; lastOkAt: string | null
  /** the page of the server this is, or sits in */
  href: string | null
  hostId: string | null
  /** a controller: how it is read and how many sensors answer */
  bmc: { via: 'redfish' | 'ipmi'; sensors: number } | null
  device: { name: string; vendor: string; model: string; serial: string; firmware: string } | null
  ports: { up: number; total: number } | null
  /** snmp: its ports may be changed from CMD */
  canWrite: boolean
}

export async function listSources(siteId: number): Promise<SourceRow[]> {
  const list = await prisma.source.findMany({
    // the controllers servers read in themselves were typed by nobody and have nothing to edit
    where: { siteId, address: { not: { startsWith: LOCAL } } }, orderBy: { createdAt: 'asc' },
    include: { host: { select: { hostname: true, name: true } }, collector: { select: { hostname: true, name: true, sourceKey: true, sourceSeenAt: true } } },
  })
  return Promise.all(list.map(async (s) => {
    const stored = s.kind !== 'proxmox' ? await readSource(s.id) : null
    const bmc = stored?.bmc ?? null
    const device = stored?.device ?? (bmc && { ...bmc, name: '' })
    const face = stored?.switch ? facePorts(stored.switch.ports) : null
    return {
      id: s.id, kind: s.kind as SourceKind, name: s.name || (s.kind === 'bmc' && s.host && (s.host.name?.trim() || s.host.hostname)) || s.node || device?.name || s.address, address: s.address, username: s.username,
      collector: s.collector.name?.trim() || s.collector.hostname,
      collectorOnline: Boolean(s.collector.sourceSeenAt && Date.now() - s.collector.sourceSeenAt.getTime() < COLLECTOR_QUIET_MS),
      // a collector enrolled afresh has another key: it says so itself a moment later, the page need not wait for it
      status: s.collector.sourceKey && !sealedFor(s.secret, s.collector.sourceKey) ? 'needs-secret' : s.status,
      detail: s.detail, fingerprint: s.fingerprint, node: s.node,
      checkedAt: s.checkedAt?.toISOString() ?? null, lastOkAt: s.lastOkAt?.toISOString() ?? null,
      href: s.hostId ? `/servers/${s.hostId}` : s.kind === 'snmp' && stored?.switch ? `/switches/${s.id}` : null, hostId: s.hostId, bmc: bmc && { via: bmc.via, sensors: bmc.sensors.length },
      device: device && { name: device.name, vendor: device.vendor, model: device.model, serial: device.serial, firmware: device.firmware },
      ports: face && { up: face.filter((p) => p.up).length, total: face.length },
      metrics: stored?.metrics ?? null, canWrite: s.canWrite,
    }
  }))
}

export type SaveResult = { ok: true; id: string } | { ok: false; reason: 'no-collector' | 'collector-old' | 'taken' | 'not-found' | 'host' }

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

  const host = input.kind === 'bmc' ? await prisma.agent.findFirst({ where: { id: input.hostId, siteRefId: siteId, revokedAt: null }, select: { id: true, hostname: true } }) : null
  if (input.kind === 'bmc' && !host) return { ok: false, reason: 'host' }

  // the id is part of the seal, so it has to exist before the row does
  const id = existing?.id ?? `s${randomBytes(12).toString('hex')}`
  const secret = sealForCollector({ password: input.password, privPassword: input.privPassword, authProtocol: input.authProtocol, ...(input.writePassword ? { writePassword: input.writePassword } : {}) }, collector.sourceKey,
    { id, kind: input.kind, address: input.address, username: input.username })
  const data = {
    collectorId: collector.id, kind: input.kind, name: input.name || null, address: input.address, username: input.username, secret,
    canWrite: input.kind === 'snmp' && Boolean(input.writePassword || input.username),
    status: 'waiting', detail: null, fingerprint: null, ...(host ? { hostId: host.id, node: host.hostname } : {}),
  }
  if (existing) {
    await prisma.source.update({ where: { id }, data: { ...data, rev: { increment: 1 } } })
    // another address may be another machine: what was read before is not its
    if (existing.address !== input.address || existing.kind !== input.kind || (host && existing.hostId !== host.id)) await forget(id, existing.kind, existing.hostId, siteId)
  } else {
    await prisma.source.create({ data: { id, siteId, createdBy: opts.by.slice(0, 64), ...data } })
  }
  return { ok: true, id }
}

export async function deleteSource(siteId: number, id: string): Promise<boolean> {
  const s = await prisma.source.findFirst({ where: { id, siteId }, select: { id: true, kind: true, hostId: true, collector: { select: { id: true, siteRefId: true } } } })
  if (!s) return false
  await forget(id, s.kind, s.hostId, siteId)
  await prisma.source.delete({ where: { id } })
  // a switch that is no longer read is no longer offered either
  if (s.kind === 'snmp') await reportDevices(s.collector)
  return true
}

/** Drops what was read, and the server that existed only because of it. Its device in Inventory stays: a person
 *  accepted that one, and the iron did not go anywhere. */
async function forget(id: string, kind: string, hostId: string | null, siteId: number): Promise<void> {
  await dropSource(id)
  // a controller did not make the server it sits in, and does not take it along; an exporter made none either
  if (kind === 'bmc' && hostId) {
    const host = await prisma.agent.findUnique({ where: { id: hostId }, select: { hostname: true } })
    if (host) {
      await rm(join(SNAPSHOTS_DIR, bmcDisksFile(host.hostname)), { force: true })
      written.delete(join(SNAPSHOTS_DIR, bmcDisksFile(host.hostname)))
    }
  }
  if (kind === 'bmc' || kind === 'exporter') return
  await prisma.source.update({ where: { id }, data: { hostId: null, node: null, lastOkAt: null } })
  if (!hostId) return
  const others = await prisma.source.count({ where: { hostId, kind: 'proxmox', id: { not: id } } })
  const host = await prisma.agent.findUnique({ where: { id: hostId }, select: { hostname: true, tokenHash: true, collectorId: true, siteRefId: true } })
  if (others || !host || host.tokenHash || !host.collectorId || host.siteRefId !== siteId) return
  await prisma.agent.delete({ where: { id: hostId } })
  await rm(join(SNAPSHOTS_DIR, `${host.hostname}.json`), { force: true })
  written.delete(join(SNAPSHOTS_DIR, `${host.hostname}.json`))
}

// ── the collector's end ──

export interface HandedSource { id: string; kind: string; address: string; username: string; secret: string; rev: number; fans?: { percent: number; set: number; held: boolean }; backup?: BackupWish; rest?: boolean; port?: Wishes['port']; power?: Wishes['power'] }

/** What this collector is to read. */
export async function sourcesFor(agentId: string, ownOnly = false): Promise<HandedSource[]> {
  const list = await prisma.source.findMany({
    where: { collectorId: agentId, ...(ownOnly ? { address: { startsWith: LOCAL } } : {}) }, orderBy: { createdAt: 'asc' },
    select: { id: true, kind: true, address: true, username: true, secret: true, rev: true, fansOn: true, fansPercent: true, fansSetAt: true, hostId: true },
  })
  const hosts = list.flatMap((s) => (s.kind === 'bmc' && s.hostId && !s.address.startsWith(LOCAL) ? [s.hostId] : []))
  const [wishes, inside] = await Promise.all([
    taskWishes(list.filter((s) => s.kind === 'snmp' || s.kind === 'bmc').map((s) => s.id)),
    hosts.length ? prisma.source.findMany({ where: { kind: 'bmc', hostId: { in: hosts }, address: { startsWith: LOCAL } }, select: { hostId: true, lastOkAt: true } }) : [],
  ])
  const backups = await backupWishes(list.filter((s) => s.kind === 'proxmox').map((s) => s.id))
  return Promise.all(list.map(async ({ fansOn, fansPercent, fansSetAt, hostId, ...s }) => {
    const rest = s.kind === 'bmc' && mayRest({ address: s.address, fansOn, hostId }, inside)
    const fans = s.kind === 'bmc' ? fanWish({ fansOn, fansPercent, fansSetAt }, (await readSource(s.id))?.fans) : undefined
    return { ...s, address: s.address.startsWith(LOCAL) ? 'local' : s.address, secret: s.secret ?? '', ...(fans ? { fans } : {}), ...(backups.has(s.id) ? { backup: backups.get(s.id) } : {}), ...(rest ? { rest } : {}), ...wishes.get(s.id) }
  }))
}

/** An agent on iron reads the management controller of its own machine from inside (agent/ipmilocal_linux.go): it needs no
 *  address and no login, so nobody enters it — it is there as long as the machine says it has one. */
export async function noteLocalBmc(agent: AgentIdentity, has: unknown): Promise<void> {
  if (typeof has !== 'boolean' || agent.siteRefId == null) return
  const address = `${LOCAL}${agent.id}`
  const row = await prisma.source.findFirst({ where: { collectorId: agent.id, kind: 'bmc', address }, select: { id: true, siteId: true } })
  if (row && has && row.siteId === agent.siteRefId) return
  if (row) { await dropSource(row.id); await prisma.source.delete({ where: { id: row.id } }) }
  if (!has) return
  await prisma.source.create({ data: {
    id: `s${randomBytes(12).toString('hex')}`, siteId: agent.siteRefId, collectorId: agent.id, hostId: agent.id, node: agent.hostname, kind: 'bmc', address, createdBy: 'agent',
  } })
}

export async function noteCollectorKey(agentId: string, publicKey: string): Promise<void> {
  await prisma.agent.update({ where: { id: agentId }, data: { sourceKey: publicKey, sourceSeenAt: new Date() } })
}

interface Result {
  id?: unknown; rev?: unknown; status?: unknown; detail?: unknown; fingerprint?: unknown; node?: unknown
  readings?: unknown; system?: unknown; enclosures?: unknown; slots?: unknown; host?: unknown; switch?: unknown; bmc?: unknown; fans?: unknown; backup?: unknown; port?: unknown; power?: unknown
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

/** The files the rest of the hub reads are written when they say something new, and once a minute otherwise: a source
 *  answers every five seconds, and nearly every time with the same ports and the same disks. */
const written = new Map<string, { said: string; at: number }>()
async function writeIfNew(dir: string, file: string, body: object, said: string): Promise<void> {
  const path = join(dir, file), had = written.get(path)
  if (had?.said === said && Date.now() - had.at < 60_000) return
  await mkdir(dir, { recursive: true })
  await writeWhole(path, JSON.stringify(body))
  written.set(path, { said, at: Date.now() })
}

/** The last count of a node's network and what came of it. Proxmox counts every ten seconds: in between, the same rate. */
const counted = new Map<string, NetCounters & { rate: NetRate | null }>()
function rateOf(id: string, node: string, answer: unknown): NetRate | null {
  const now = pveNetCounters(answer, node), key = `${id}|${node}`, before = counted.get(key)
  if (!now) return null
  if (before && now.at === before.at) return before.rate
  const rate = netRate(before, now)
  counted.set(key, { ...now, rate })
  return rate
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
  // what became of something asked for is said whatever else went wrong
  if (src.kind === 'snmp') await takeTaskReport(id, 'port', r.port)
  if (src.kind === 'bmc') await takeTaskReport(id, 'power', r.power)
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
      switch: { uptime: sw.uptime, ports: sw.ports, learned: sw.learned ?? old?.switch?.learned ?? {}, ...(sw.vlans ? { vlans: sw.vlans } : {}) },
    })
    await prisma.source.update({ where: { id }, data: note })
    await store(exposition(switchMetrics(sw.ports, sw.uptime), { cmd_source: id, cmd_agent: agent.id }, now))
    return true
  }

  if (src.kind === 'bmc') {
    const bmc = normalizeBmc(r.bmc)
    if (!bmc) throw new Error('not a controller report')
    // a server read by the collector is made afresh when its Proxmox is entered again: known by its name then
    const host = await prisma.agent.findFirst({ where: { ...(src.hostId ? { id: src.hostId } : { hostname: src.node ?? '', siteRefId: src.siteId }), revokedAt: null }, select: { id: true, hostname: true } })
    await writeSource(id, { at: new Date(now).toISOString(), readings: {}, bmc, fans: normalizeFans(r.fans) })
    await prisma.source.update({ where: { id }, data: { ...note, ...(host ? { hostId: host.id, node: host.hostname } : {}) } })
    if (!host) return false
    if (!src.address.startsWith(LOCAL) && await turnOnIfOff(id, bmc.power)) logger.warn({ audit: 'server-power', user: 'CMD', server: host.hostname, action: 'on' }, 'the server was found switched off and is turned on')
    // Which of two tellers is shown is decided where the figures are read (lib/ironVoice.ts). What the machine asks its
    // own controller is kept only while nobody else tells it: the same sensors twice would be twice the room for nothing
    const name = safeHost(host.hostname), inside = src.address.startsWith(LOCAL)
    const told = inside ? await query(`count({__name__=~"ipmi_temperature_celsius|ipmi_fan_speed_rpm",cmd_host="${name}",cmd_source!="${id}"})`).catch(() => []) : []
    // one kept in reserve said only that it is there: no figures
    if ((bmc.sensors.length || bmc.power === false) && !(Number(told[0]?.value[1]) > 0)) await store(exposition(bmcMetrics(bmc), { cmd_host: name, cmd_source: id, cmd_agent: agent.id, cmd_via: inside ? 'local' : bmc.via }, now))
    // its disks are told in any case: a disk read by two ways is one disk, by its serial (collectors/monitoring.ts)
    const disks = normalizeDisks((r.bmc as { disks?: unknown }).disks)
    const parts = normalizeParts((r.bmc as { parts?: unknown }).parts)
    if (disks.length) await store(exposition(diskMetrics(disks), { cmd_host: name, cmd_source: id, cmd_agent: agent.id }, now))
    if (disks.length || parts.length) await writeIfNew(SNAPSHOTS_DIR, bmcDisksFile(host.hostname), { at: now, disks, parts }, JSON.stringify([disks, parts]))
    return false
  }

  if (src.kind === 'exporter') {
    const text = typeof (r.readings as Record<string, unknown> | undefined)?.metrics === 'string' ? (r.readings as Record<string, string>).metrics : ''
    const lines = exporterLines(text)
    await writeSource(id, { at: new Date(now).toISOString(), readings: {}, metrics: lines.length })
    await prisma.source.update({ where: { id }, data: note })
    if (lines.length) await store(exposition(lines, { cmd_source: id, cmd_agent: agent.id }, now))
    return false
  }

  const node = str(r.node, 63)
  if (!NODE.test(node)) throw new Error('no node name')
  const { [PVE_EXPORT]: counters, ...fresh } = r.readings && typeof r.readings === 'object' && !Array.isArray(r.readings) ? r.readings as Record<string, unknown> : {}
  const readings = mergeReadings(src.node === node ? old?.readings ?? {} : {}, fresh, now)
  await writeSource(id, { at: new Date(now).toISOString(), readings })
  const host = await hostOf(agent, src.siteId, node, readings, now, r.system as SourceSystem | undefined, r.enclosures, r.slots)
  await prisma.source.update({ where: { id }, data: { ...note, node, hostId: host.id } })
  await takeBackupReport(id, r.backup)
  // a server that reports for itself has its own figures, better ones, under the same name
  const own = host.mine ? pveMetrics(readings, node, now, normalizeHostFigures(r.host), rateOf(id, node, counters)) : []
  // its guests it does not report: they are told in either case
  if (host.id) await store(exposition([...own, ...guestMetrics(readings, node)], { cmd_host: safeHost(node), cmd_agent: agent.id }, now))
  return false
}

/** The server this Proxmox is in the list of servers: made on the first answer, or the one that is there already. */
async function hostOf(agent: AgentIdentity, siteId: number, node: string, readings: StoredSource['readings'], now: number, system?: SourceSystem, enclosures?: unknown, slots?: unknown): Promise<{ id: string | null; mine: boolean }> {
  const snap = normalizeSnapshot(pveSnapshot(readings, node, now, system, enclosures, slots))
  if (!snap) throw new Error('no usable snapshot')
  const row = await recordCollectedHost({ collector: { id: agent.id, site: agent.site, siteRefId: agent.siteRefId }, hostname: snap.host.hostname, os: snap.host.os })
  if ('ok' in row) {
    // it reports for itself. In the same site it may still lend its page the guests and the disks read here
    const own = await prisma.agent.findUnique({ where: { hostname: snap.host.hostname }, select: { id: true, siteRefId: true } })
    return { id: own && own.siteRefId === siteId ? own.id : null, mine: false }
  }
  await writeIfNew(SNAPSHOTS_DIR, `${snap.host.hostname}.json`, snap, JSON.stringify({ ...snap, capturedAt: '' }))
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
  const report = { collector: agent.id, siteId: agent.siteRefId, devices }
  await writeIfNew(DEVICE_REPORTS_DIR, `${agent.id}-sources.json`, { capturedAt: new Date().toISOString(), ...report }, JSON.stringify(report))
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
