// A host snapshot (deploy/host/cmd-sync → /api/sync/snapshot) reduced to what the equipment registry uses:
// host name, physical interfaces with MACs, disks with serials. v4 as sent, the older v3 reduced to the same.
// The latest one per host lives in SNAPSHOTS_DIR; discovery reads it (lib/registry/discovery.ts).
import { readdir, readFile } from 'fs/promises'
import { join } from 'path'

export const SNAPSHOTS_DIR = process.env.SNAPSHOTS_DIR ?? '/backups/snapshots'
const MAX_ITEMS = 256

export interface HostSnapshot {
  capturedAt: string
  host: { hostname: string; device: string }
  interfaces: { name: string; mac: string; state: string }[]
  disks: { name: string; model: string; serial: string; wwn: string; sizeBytes: number }[]
}

function sanitizeHostname(h: unknown): string | null {
  return typeof h === 'string' && h.length <= 64 && /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(h) ? h : null
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const sizeOf = (v: unknown) => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.max(0, v)
  const m = typeof v === 'string' ? /^([\d.]+)([KMGTP]?)/i.exec(v) : null
  return m ? Number(m[1]) * 1024 ** ' KMGTP'.indexOf((m[2] || ' ').toUpperCase()) : 0
}

/** v4 as is, v3 reduced to the same facts; null when the body is not a snapshot */
export function normalizeSnapshot(body: unknown): HostSnapshot | null {
  const s = body as Record<string, unknown> | null
  // a stored snapshot is already reduced (no version field)
  if (s && typeof s === 'object' && s.version === undefined && Array.isArray(s.interfaces) && Array.isArray(s.disks)) return normalizeSnapshot({ ...s, version: 4 })
  if (!s || typeof s !== 'object' || (s.version !== 3 && s.version !== 4)) return null
  const host = (s.host ?? {}) as Record<string, unknown>
  const hostname = sanitizeHostname(host.hostname)
  const capturedAt = str(s.capturedAt, 40)
  if (!hostname || !/^[0-9TZ:.+-]+$/.test(capturedAt)) return null
  const rawIfaces = (s.version === 4 ? s.interfaces : (s.network as Record<string, unknown> | undefined)?.interfaces) as unknown[] | undefined
  const rawDisks = (s.version === 4 ? s.disks : (s.storage as Record<string, unknown> | undefined)?.blockDevices) as unknown[] | undefined
  const interfaces = (Array.isArray(rawIfaces) ? rawIfaces : []).slice(0, MAX_ITEMS).map((x) => x as Record<string, unknown>)
    .filter((x) => typeof x.mac === 'string' && /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(x.mac) && x.mac !== '00:00:00:00:00:00')
    .map((x) => ({ name: str(x.name, 32), mac: (x.mac as string).toLowerCase(), state: str(x.state, 16) }))
  const disks = (Array.isArray(rawDisks) ? rawDisks : []).slice(0, MAX_ITEMS).map((x) => x as Record<string, unknown>)
    .filter((x) => str(x.serial, 120))
    .map((x) => ({ name: str(x.name, 32), model: str(x.model, 120), serial: str(x.serial, 120), wwn: str(x.wwn, 64), sizeBytes: sizeOf(x.sizeBytes ?? x.size) }))
  return { capturedAt, host: { hostname, device: str(host.device, 64) }, interfaces, disks }
}

/** the latest snapshot of every host */
export async function readSnapshots(): Promise<HostSnapshot[]> {
  const files = await readdir(SNAPSHOTS_DIR).catch(() => [] as string[])
  const out: HostSnapshot[] = []
  for (const f of files.filter((x) => x.endsWith('.json'))) {
    const s = normalizeSnapshot(JSON.parse(await readFile(join(SNAPSHOTS_DIR, f), 'utf-8').catch(() => 'null')) as unknown)
    if (s) out.push(s)
  }
  return out
}
