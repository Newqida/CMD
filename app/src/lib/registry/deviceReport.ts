// What a collector saw at its site that is not a server: a BMC answering Redfish, a switch, a UPS or a PDU
// answering SNMP. The server side of the same idea as a host snapshot — one file per collector, the latest
// one kept, read by the registry's discovery, which proposes the devices it does not know yet.
//
// Why not the host snapshot format: a switch has no disks and a UPS has no network cards, and squeezing them
// into a shape built around a server would mean inventing fields nobody reads. A reported device says the
// few things such a box can actually be asked for, and says nothing it cannot.

import { readdir, readFile } from 'fs/promises'
import { join } from 'path'
import { SNAPSHOTS_DIR } from './snapshot'

export const DEVICE_REPORTS_DIR = join(SNAPSHOTS_DIR, 'devices')

/** What kind of box answered. The registry's own roles, minus the ones only a person can tell apart. */
export const REPORTED_KINDS = ['bmc', 'switch', 'ups', 'pdu', 'router', 'other'] as const
export type ReportedKind = (typeof REPORTED_KINDS)[number]

export interface ReportedDevice {
  kind: ReportedKind
  /** how it was reached: an address or a name, and what identifies it when it has no serial */
  address: string
  /** what it calls itself (Redfish name, SNMP sysName); empty when it did not say */
  name: string
  vendor: string
  model: string
  serial: string
  firmware: string
  /** one line the box said about itself (SNMP sysDescr), kept whole for the person reading the proposal */
  description: string
}

export interface DeviceReport {
  capturedAt: string
  /** the agent that collected it; the hub fills this in, never the report */
  collector: string
  siteId: number | null
  devices: ReportedDevice[]
}

const MAX_DEVICES = 256
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const isKind = (v: string): v is ReportedKind => (REPORTED_KINDS as readonly string[]).includes(v)

/** A device is worth keeping when it can be addressed; everything else about it may be empty. */
export function normalizeDevices(input: unknown): ReportedDevice[] | null {
  if (!Array.isArray(input)) return null
  const out: ReportedDevice[] = []
  for (const raw of input.slice(0, MAX_DEVICES)) {
    if (!raw || typeof raw !== 'object') continue
    const d = raw as Record<string, unknown>
    const address = str(d.address, 120)
    if (!address) continue
    const kind = str(d.kind, 16)
    out.push({
      kind: isKind(kind) ? kind : 'other',
      address,
      name: str(d.name, 64),
      vendor: str(d.vendor, 120),
      model: str(d.model, 120),
      serial: str(d.serial, 120),
      firmware: str(d.firmware, 64),
      description: str(d.description, 300),
    })
  }
  return out
}

/** The latest report of every collector. A file that cannot be read is skipped, never fatal. */
export async function readDeviceReports(): Promise<DeviceReport[]> {
  let names: string[]
  try {
    names = await readdir(DEVICE_REPORTS_DIR)
  } catch {
    return []
  }
  const out: DeviceReport[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const parsed = JSON.parse(await readFile(join(DEVICE_REPORTS_DIR, name), 'utf-8')) as DeviceReport
      const devices = normalizeDevices(parsed.devices)
      if (!devices) continue
      out.push({
        capturedAt: str(parsed.capturedAt, 40),
        collector: str(parsed.collector, 64),
        siteId: typeof parsed.siteId === 'number' ? parsed.siteId : null,
        devices,
      })
    } catch {
      // a half-written or hand-edited file must not take the registry down with it
    }
  }
  return out
}
