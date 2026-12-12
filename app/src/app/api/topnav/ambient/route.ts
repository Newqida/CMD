import { NextResponse } from 'next/server'
import { hostServerDevice } from '@/lib/servers'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { unstable_cache } from 'next/cache'
import { get } from '@/lib/collect/store'
import { withMetrics } from '@/lib/metrics'
import { requireReader } from '@/lib/auth'

// Ambient pills for the TopNav in the Japan preset. One endpoint → one poll on the client,
// instead of three separate requests.
//
//   backupAgeSec  — seconds since the last successful pg_dump in /backups
//   hostAmbientC  — ambient temperature from the BMC (room temperature)
//   hostCpuAvgPct — average CPU% across the cluster (the "pulse")
//
// All three are optional — if one source fails, the others still arrive.
// Cache 15s: short so the pill feels alive, but it does not hammer the BMC/Prometheus.

export const dynamic = 'force-dynamic'

// The same variable the rest of the code uses, so a native install finds the folder where it really is
const BACKUP_DIR = process.env.PG_BACKUP_DIR ?? '/backups'

interface AmbientPayload {
  backupAgeSec:  number | null
  hostAmbientC:  number | null
  hostCpuAvgPct: number | null
}

async function readBackupAgeSec(): Promise<number | null> {
  try {
    const files = readdirSync(BACKUP_DIR)
      .filter(f => f.startsWith('command_center-') && f.endsWith('.sql.gz'))
    if (files.length === 0) return null
    // Take the newest mtime, avoid a full sort — a linear min.
    let newest = 0
    for (const f of files) {
      const m = statSync(join(BACKUP_DIR, f)).mtimeMs
      if (m > newest) newest = m
    }
    return Math.round((Date.now() - newest) / 1000)
  } catch { return null }
}

async function readHostAmbientC(): Promise<number | null> {
  // From the ipmi.thermal collector (Prometheus ipmi_exporter).
  // (It used to call /api/hardware internally and look up the wrong field,
  // so the ambient pill was never shown.)
  const d = get<{ servers?: Record<string, { temperatures?: { name: string; celsius: number }[] }> }>('ipmi.thermal')?.data?.servers?.[hostServerDevice()]
  const ambient = d?.temperatures?.find(t => t.name.toLowerCase().includes('ambient'))
  return typeof ambient?.celsius === 'number' ? Math.round(ambient.celsius) : null
}

async function readHostCpuAvg(): Promise<number | null> {
  // From the normal.kpi collector (same 5 min host CPU query); stale data is not shown as current
  const e = get<{ cpu?: number }>('normal.kpi')
  const v = e && !e.stale ? e.data?.cpu : undefined
  return typeof v === 'number' ? Math.round(v * 10) / 10 : null
}

const getCached = unstable_cache(
  async (): Promise<AmbientPayload> => {
    const [backupAgeSec, hostAmbientC, hostCpuAvgPct] = await Promise.all([
      readBackupAgeSec(),
      readHostAmbientC(),
      readHostCpuAvg(),
    ])
    return { backupAgeSec, hostAmbientC, hostCpuAvgPct }
  },
  ['topnav-ambient-v1'],
  { revalidate: 15, tags: ['prometheus'] },
)

async function handleGet() {
  const denied = await requireReader()
  if (denied) return denied
  const data = await getCached()
  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'private, max-age=10' },
  })
}

// request count and duration per route: cmd_http_* (lib/metrics.ts)
export const GET = withMetrics('/api/topnav/ambient', handleGet)
