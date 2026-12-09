import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { lokiLogs } from '@/lib/collect/prom'
import { moduleOff } from '@/lib/moduleGuard'

// GET /api/firewall/events?days=7 — the gateway firewall feed: packets the gateway dropped and logged
// (rc.firewall LOG rules "[DROP-IN]", "[DROP-FWD]", "DROP-BAN:", scans). The lines come from Loki, job="gw_firewall"
// (Alloy on the Proxmox host reads them from the kernel journal); broadcast and multicast are filtered out there.
export const dynamic = 'force-dynamic'

const MAX = 200
const field = (line: string, k: string) => new RegExp(`\\b${k}=(\\S*)`).exec(line)?.[1] ?? ''

export interface FwEvent { ts: number; event: string; src: string; dst: string; proto: string; dport: string; inIf: string; outIf: string }

export async function GET(req: Request) {
  const off = moduleOff('firewall')
  if (off) return off
  const { error } = await requireRole('viewer')
  if (error) return error
  const days = Math.min(30, Math.max(1, Number(new URL(req.url).searchParams.get('days')) || 7))
  try {
    const lines = await lokiLogs('{job="gw_firewall"}', MAX, days * 86400)
    const events: FwEvent[] = lines.map(l => ({
      ts: l.ts,
      event: l.labels.event ?? (/\[DROP-FWD\]/.test(l.line) ? 'fwd' : /DROP-BAN:/.test(l.line) ? 'ban' : /scan:/.test(l.line) ? 'scan' : 'in'),
      src: field(l.line, 'SRC'), dst: field(l.line, 'DST'), proto: field(l.line, 'PROTO'),
      dport: field(l.line, 'DPT'), inIf: field(l.line, 'IN'), outIf: field(l.line, 'OUT'),
    }))
    return NextResponse.json({ events, days })
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 })
  }
}
