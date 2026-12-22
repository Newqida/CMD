// What the collectors read, as the latest answer to every question: one file per source beside the snapshots.
//
// A Proxmox source is kept as the answers of its API under the paths they came from. That is the whole trick: the
// readers CMD already has (lib/proxmox.ts) take a target to ask, and a stored source is one — so the page of a host
// nothing is installed on is built by the same code as any other. Asking it for something that was not collected
// fails the way a Proxmox without that right would.

import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import type { AxiosInstance } from 'axios'
import type { PveTarget } from '@/lib/proxmox'
import { SNAPSHOTS_DIR } from '@/lib/registry/snapshot'
import type { ReportedDevice } from '@/lib/registry/deviceReport'

const DIR = join(SNAPSHOTS_DIR, 'sources')
const ID = /^[a-z0-9]{8,40}$/

export interface SwitchPort {
  index: number; name: string; alias: string; mac: string; type: number
  admin: boolean; up: boolean; mbps: number; in: number; out: number
  /** the socket in use of a port that has a jack and a cage; absent — the switch does not say */
  medium?: 'rj45' | 'sfp'
  /** the VLAN of untagged traffic, and those that come with a tag */
  vlan?: number; tagged?: number[]
  /** power over Ethernet: off, on with nothing that takes it, feeding a device; absent — the port has none */
  poe?: 'off' | 'on' | 'feeding'
  /** the collector itself is behind this port: turned off, it would cut CMD off */
  own?: boolean
}
export interface SwitchData { uptime: number; ports: SwitchPort[]; learned: Record<string, string[]>; vlans?: { id: number; name: string }[] }
export interface BmcSensor { id: number; name: string; type: 'temp' | 'fan' | 'volt' | 'amp' | 'watt'; value: number; state: number }
export interface BmcData { via: 'redfish' | 'ipmi'; vendor: string; model: string; serial: string; firmware: string; power: boolean | null; sensors: BmcSensor[] }
/** What the collector did about the fans (agent/fans.go). */
/** `ready` — nobody asked for anything, and it would work. */
export interface FanReport { state: 'ready' | 'auto' | 'manual' | 'hot' | 'not-allowed' | 'unsupported' | 'refused' | 'error'; percent: number; floor: boolean; detail: string }
export interface StoredSource {
  at: string
  /** path → when it was read and what it said */
  readings: Record<string, { at: number; data: unknown }>
  switch?: SwitchData
  bmc?: BmcData
  fans?: FanReport
  /** a switch: what it says it is */
  device?: ReportedDevice
  /** an exporter: how many of CMD's samples its last page had */
  metrics?: number
}

const path = (id: string) => {
  if (!ID.test(id)) throw new Error('bad source id')
  return join(DIR, `${id}.json`)
}

// The newest answers are kept in memory, where every page reads them; the file is only what a restart begins with.
// A source answers every five seconds and a Proxmox host's answers are a megabyte: written each time, they would be
// twenty gigabytes a day onto the hub's disk. Kept on globalThis: pages and routes are bundled apart from each other.
interface Kept { s: StoredSource; savedAt: number; timer?: ReturnType<typeof setTimeout> }
const G = globalThis as unknown as { __cmdSources?: Map<string, Kept> }
const kept = (G.__cmdSources ??= new Map())
export const SAVE_EVERY_MS = 60_000

/** Shared with every other reader: not to be changed in place. */
export async function readSource(id: string): Promise<StoredSource | null> {
  const hit = kept.get(id)
  if (hit) return hit.s
  try {
    const s = JSON.parse(await readFile(path(id), 'utf-8')) as StoredSource
    const newer = kept.get(id)   // one that arrived while the file was being read
    if (newer) return newer.s
    kept.set(id, { s, savedAt: Date.now() })
    return s
  } catch {
    return null
  }
}

async function save(id: string, k: Kept): Promise<void> {
  clearTimeout(k.timer)
  k.timer = undefined
  k.savedAt = Date.now()
  await mkdir(DIR, { recursive: true })
  // written aside and put in place whole
  const tmp = `${path(id)}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(k.s), 'utf-8')
  // dropped while it was being written: it must not come back
  if (kept.get(id) !== k) await rm(tmp, { force: true })
  else await rename(tmp, path(id))
}

export async function writeSource(id: string, s: StoredSource): Promise<void> {
  path(id)   // refuses an id that is not one
  const k = kept.get(id) ?? { s, savedAt: 0 }
  k.s = s
  kept.set(id, k)
  const left = k.savedAt + SAVE_EVERY_MS - Date.now()
  if (left <= 0) return save(id, k)
  if (!k.timer) {
    k.timer = setTimeout(() => { save(id, k).catch(() => { k.savedAt = 0 }) }, left)
    k.timer.unref?.()
  }
}

export async function dropSource(id: string): Promise<void> {
  clearTimeout(kept.get(id)?.timer)
  kept.delete(id)
  await rm(path(id), { force: true })
}

/** What does not come round again within this long is no longer true of the host: a guest removed, a disk pulled. */
export const READING_LIFE_MS = 70 * 60_000

/** The new answers over the old ones, without those nobody has repeated for too long. */
export function mergeReadings(old: StoredSource['readings'], fresh: Record<string, unknown>, now: number): StoredSource['readings'] {
  const out: StoredSource['readings'] = {}
  for (const [k, v] of Object.entries(old)) if (now - v.at < READING_LIFE_MS) out[k] = v
  for (const [k, data] of Object.entries(fresh)) out[k] = { at: now, data }
  return out
}

/** An answer by path. The parameters that choose WHAT is asked are part of the name; the ones that only shape a
 *  list (limit, source, skipsmart) are not, so a reader need not know how the collector put the question. */
export function answerOf(readings: StoredSource['readings'], ask: string, params: Record<string, unknown> = {}): unknown {
  const wanted = `${ask}?`
  const hit = Object.entries(readings).find(([k]) => {
    if (k !== ask && !k.startsWith(wanted)) return false
    const has = new URLSearchParams(k.slice(wanted.length))
    return ['timeframe', 'disk'].every((p) => !has.has(p) || params[p] === undefined || String(params[p]) === has.get(p))
  })
  return hit?.[1].data
}

/** A stored source as a Proxmox to read (lib/proxmox.ts). It answers GET and nothing else. */
export function storedTarget(node: string, s: StoredSource): PveTarget {
  const get = async (ask: string, cfg?: { params?: Record<string, unknown> }) => {
    const data = answerOf(s.readings, ask, cfg?.params)
    if (data === undefined) throw new Error(`the collector has not read ${ask}`)
    return { data: { data } }
  }
  const refuse = async () => { throw new Error('a source is only read') }
  return { node, http: { get, post: refuse, put: refuse, delete: refuse } as unknown as AxiosInstance }
}
