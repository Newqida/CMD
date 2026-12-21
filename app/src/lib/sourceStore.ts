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
}
export interface SwitchData { uptime: number; ports: SwitchPort[]; learned: Record<string, string[]> }
export interface BmcSensor { id: number; name: string; type: 'temp' | 'fan' | 'volt' | 'amp' | 'watt'; value: number; state: number }
export interface BmcData { via: 'redfish' | 'ipmi'; vendor: string; model: string; serial: string; firmware: string; power: boolean | null; sensors: BmcSensor[] }
export interface StoredSource {
  at: string
  /** path → when it was read and what it said */
  readings: Record<string, { at: number; data: unknown }>
  switch?: SwitchData
  bmc?: BmcData
  /** a switch: what it says it is */
  device?: ReportedDevice
  /** an exporter: how many of CMD's samples its last page had */
  metrics?: number
}

const path = (id: string) => {
  if (!ID.test(id)) throw new Error('bad source id')
  return join(DIR, `${id}.json`)
}

export async function readSource(id: string): Promise<StoredSource | null> {
  try {
    return JSON.parse(await readFile(path(id), 'utf-8')) as StoredSource
  } catch {
    return null
  }
}

export async function writeSource(id: string, s: StoredSource): Promise<void> {
  await mkdir(DIR, { recursive: true })
  // written aside and put in place whole: a page may be reading this very file
  const tmp = `${path(id)}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, JSON.stringify(s), 'utf-8')
  await rename(tmp, path(id))
}

export async function dropSource(id: string): Promise<void> {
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
