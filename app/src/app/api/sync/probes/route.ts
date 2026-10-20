import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { loadProbes } from '@/lib/probes'

// Prometheus http_sd_configs for job blackbox-icmp-cmd: the ICMP checks set on device pages.
// No session — Prometheus sends `Authorization: Bearer CMD_PROBES_TOKEN`; without the token set this answers 404.
export const dynamic = 'force-dynamic'

function allowed(req: NextRequest): boolean {
  const want = process.env.CMD_PROBES_TOKEN
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!want || !got) return false
  const a = Buffer.from(want), b = Buffer.from(got)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function GET(req: NextRequest) {
  if (!process.env.CMD_PROBES_TOKEN) return NextResponse.json({ error: 'not configured' }, { status: 404 })
  if (!allowed(req)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const groups = (await loadProbes()).map((p) => ({
    targets: [p.target],
    labels: { device: p.device, device_id: String(p.deviceId), check_type: 'icmp' },
  }))
  return NextResponse.json(groups)
}
