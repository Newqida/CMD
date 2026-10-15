import { NextRequest, NextResponse } from 'next/server'
import { writeFile, readFile, stat, readdir, unlink } from 'fs/promises'
import { existsSync } from 'fs'
import { join } from 'path'
import { logger } from '@/lib/logger'
import { upsertInfraArticle } from '@/lib/wikiSync'

// /api/sync/snapshot — receives a JSON snapshot from the host script.
//
// Storage layout (persistent bind mount /backups/snapshots):
//   <hostname>.json                                — always the latest snapshot (for fast reads)
//   history/<hostname>/YYYY-MM-DDTHH-MM-SSZ.json   — timestamped, for history/diff
//
// Rotation: keep the last `HISTORY_KEEP` (default 24 = one day with an hourly timer)
// per host, older ones are deleted. A full snapshot is ~15KB — 24 files = ~360KB per host.
//
// POST — Bearer token auth (CMD_SYNC_TOKEN).
// GET  — public read. Three modes:
//   /api/sync/snapshot                    — host list + summary
//   /api/sync/snapshot?host=X             — latest snapshot for host
//   /api/sync/snapshot?host=X&history=1   — list of historical snapshots (name+ts)
//   /api/sync/snapshot?host=X&at=<ts>     — a specific historical snapshot by timestamp

export const dynamic = 'force-dynamic'

const SNAPSHOTS_DIR = process.env.SNAPSHOTS_DIR ?? '/backups/snapshots'
const HISTORY_KEEP  = parseInt(process.env.SNAPSHOT_HISTORY_KEEP ?? '24', 10) || 24

interface Snapshot {
  version:    number
  capturedAt: string
  host: {
    hostname: string
    [k: string]: unknown
  }
  [k: string]: unknown
}

function sanitizeHostname(h: string): string | null {
  if (!h || typeof h !== 'string' || h.length > 64) return null
  if (!/^[a-zA-Z0-9._-]+$/.test(h)) return null
  return h
}

function sanitizeTs(ts: string): string | null {
  // ISO with/without TZ. Allowed: digits + T + Z + `+`/`-` + `:` + `.` (milliseconds).
  // `+` used to be missing — timestamps with a TZ offset `+02:00` were rejected.
  if (!ts || ts.length > 40) return null
  if (!/^[0-9TZ:.+\-]+$/.test(ts)) return null
  return ts
}

async function requireBearer(req: NextRequest): Promise<boolean> {
  const expected = process.env.CMD_SYNC_TOKEN
  if (!expected) return false
  const auth = req.headers.get('authorization') ?? ''
  const m = auth.match(/^Bearer\s+(.+)$/)
  if (!m) return false
  return m[1] === expected
}

async function ensureDirs(hostname: string) {
  const { mkdir } = await import('fs/promises')
  await mkdir(join(SNAPSHOTS_DIR, 'history', hostname), { recursive: true })
}

// tsToFileName: ISO → safe file name (`:` replaced with `-`)
function tsToFileName(iso: string): string {
  return iso.replace(/:/g, '-') + '.json'
}
// fileNameToTs: the reverse. Works with both formats:
//   - UTC:    `2026-07-09T18-20-54Z.json`         → `2026-07-09T18:20:54Z`
//   - TZ:    `2026-07-09T22-20-54+02-00.json`     → `2026-07-09T22:20:54+02:00`
// It used to match only the `Z` suffix — TZ variants came back with dashes
// and `new Date(...)` gave Invalid Date in the UI selectors.
function fileNameToTs(name: string): string {
  const noExt = name.replace(/\.json$/, '')
  return noExt.replace(
    /T(\d{2})-(\d{2})-(\d{2})(\.\d+)?(Z|[+-]\d{2}-\d{2})?$/,
    (_m, h, m, s, ms = '', tz = '') => {
      // Fix TZ offset `+HH-MM` / `-HH-MM` → `+HH:MM` / `-HH:MM`. `Z` is left alone.
      const tzFixed = tz.replace(/^([+-])(\d{2})-(\d{2})$/, '$1$2:$3')
      return `T${h}:${m}:${s}${ms}${tzFixed}`
    },
  )
}

async function rotateHistory(hostname: string) {
  const dir = join(SNAPSHOTS_DIR, 'history', hostname)
  if (!existsSync(dir)) return
  const files = (await readdir(dir)).filter(f => f.endsWith('.json')).sort()
  const excess = files.length - HISTORY_KEEP
  if (excess <= 0) return
  await Promise.all(
    files.slice(0, excess).map(f => unlink(join(dir, f)).catch(() => {})),
  )
}

export async function POST(req: NextRequest) {
  if (!await requireBearer(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 })
  }

  const snap = body as Partial<Snapshot>
  if (!snap || typeof snap !== 'object' || snap.version !== 3) {
    return NextResponse.json({ error: 'expected version:3 snapshot' }, { status: 400 })
  }
  const hostname = sanitizeHostname(snap.host?.hostname ?? '')
  if (!hostname) {
    return NextResponse.json({ error: 'invalid or missing host.hostname' }, { status: 400 })
  }
  if (!snap.capturedAt || typeof snap.capturedAt !== 'string') {
    return NextResponse.json({ error: 'missing capturedAt' }, { status: 400 })
  }

  try {
    await ensureDirs(hostname)
    const latestPath  = join(SNAPSHOTS_DIR, `${hostname}.json`)
    const historyPath = join(SNAPSHOTS_DIR, 'history', hostname, tsToFileName(snap.capturedAt))
    const jsonStr = JSON.stringify(snap, null, 2)
    // Write to both places in parallel.
    await Promise.all([
      writeFile(latestPath, jsonStr, 'utf-8'),
      writeFile(historyPath, jsonStr, 'utf-8'),
    ])
    await rotateHistory(hostname)
    // Auto-sync the latest snapshot → wiki article. The POST is not blocked if the wiki
    // upsert fails: the snapshot is already on disk, a wiki error must not break
    // the main pipeline.
    try {
      const w = await upsertInfraArticle(snap as Snapshot)
      logger.info({ audit: 'wiki-autosync', hostname, articleId: w.id, action: w.action }, 'infra article synced')
    } catch (e) {
      logger.warn({ audit: 'wiki-autosync', hostname, error: (e as Error).message }, 'wiki autosync failed')
    }
    return NextResponse.json({ ok: true, hostname, bytes: jsonStr.length })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}

export async function GET(req: NextRequest) {
  const url = new URL(req.url)
  const host = url.searchParams.get('host')
  const wantHistory = url.searchParams.get('history') === '1'
  const at = url.searchParams.get('at')

  try {
    if (!existsSync(SNAPSHOTS_DIR)) {
      return NextResponse.json({ hosts: [] })
    }

    // ------- single host mode -------
    if (host) {
      const cleaned = sanitizeHostname(host)
      if (!cleaned) return NextResponse.json({ error: 'invalid host' }, { status: 400 })

      // History list — {timestamp, bytes} for the UI selector
      if (wantHistory) {
        const dir = join(SNAPSHOTS_DIR, 'history', cleaned)
        if (!existsSync(dir)) return NextResponse.json({ history: [] })
        const files = (await readdir(dir)).filter(f => f.endsWith('.json')).sort().reverse()
        const items = await Promise.all(files.map(async f => {
          const st = await stat(join(dir, f))
          return {
            timestamp: fileNameToTs(f),
            file:      f,
            bytes:     st.size,
          }
        }))
        return NextResponse.json({ hostname: cleaned, history: items, keeping: HISTORY_KEEP })
      }

      // Specific historical snapshot by `at` timestamp
      if (at) {
        const safeTs = sanitizeTs(at)
        if (!safeTs) return NextResponse.json({ error: 'invalid at timestamp' }, { status: 400 })
        const dir = join(SNAPSHOTS_DIR, 'history', cleaned)
        const file = join(dir, tsToFileName(safeTs))
        if (!existsSync(file)) {
          return NextResponse.json({ error: 'no snapshot at timestamp' }, { status: 404 })
        }
        const content = await readFile(file, 'utf-8')
        return NextResponse.json(JSON.parse(content))
      }

      // Latest
      const path = join(SNAPSHOTS_DIR, `${cleaned}.json`)
      if (!existsSync(path)) {
        return NextResponse.json({ error: 'no snapshot for host' }, { status: 404 })
      }
      const content = await readFile(path, 'utf-8')
      return NextResponse.json(JSON.parse(content))
    }

    // ------- list hosts mode -------
    const files = (await readdir(SNAPSHOTS_DIR))
      .filter(f => f.endsWith('.json'))
    const hosts = await Promise.all(files.map(async f => {
      const path = join(SNAPSHOTS_DIR, f)
      const st = await stat(path)
      return {
        hostname:   f.replace(/\.json$/, ''),
        capturedAt: st.mtime.toISOString(),
        ageSec:     Math.floor((Date.now() - st.mtimeMs) / 1000),
        bytes:      st.size,
      }
    }))
    hosts.sort((a, b) => a.hostname.localeCompare(b.hostname))
    return NextResponse.json({ hosts })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 })
  }
}
