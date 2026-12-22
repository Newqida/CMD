import { NextRequest, NextResponse } from 'next/server'
import { mkdir } from 'fs/promises'
import { writeWhole } from '@/lib/wholeFile'
import { join } from 'path'
import { timingSafeEqual } from 'crypto'
import { logger } from '@/lib/logger'
import { normalizeSnapshot, SNAPSHOTS_DIR } from '@/lib/registry/snapshot'

// POST /api/sync/snapshot — a host snapshot from deploy/host/cmd-sync (Bearer CMD_SYNC_TOKEN): the host name,
// physical interfaces with MACs and the disks with serials. Only the latest snapshot per host is kept
// (/backups/snapshots/<host>.json); it is a discovery source of the equipment registry (lib/registry/discovery.ts).
// The older v3 format (with OS, services, containers) is accepted and reduced to the same facts.
export const dynamic = 'force-dynamic'


function requireBearer(req: NextRequest): boolean {
  const expected = process.env.CMD_SYNC_TOKEN
  if (!expected) return false
  const m = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/)
  if (!m) return false
  const got = Buffer.from(m[1]), want = Buffer.from(expected)
  return got.length === want.length && timingSafeEqual(got, want)
}

export async function POST(req: NextRequest) {
  if (!requireBearer(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const snap = normalizeSnapshot(await req.json().catch(() => null))
  if (!snap) return NextResponse.json({ error: 'expected a version 3 or 4 snapshot with host.hostname and capturedAt' }, { status: 400 })
  try {
    await mkdir(SNAPSHOTS_DIR, { recursive: true })
    const json = JSON.stringify(snap)
    await writeWhole(join(SNAPSHOTS_DIR, `${snap.host.hostname}.json`), json)
    return NextResponse.json({ ok: true, hostname: snap.host.hostname, bytes: json.length })
  } catch (e) {
    logger.warn({ audit: 'snapshot', hostname: snap.host.hostname, error: (e as Error).message }, 'snapshot write failed')
    return NextResponse.json({ error: 'write failed' }, { status: 500 })
  }
}
