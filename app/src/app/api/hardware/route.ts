import { NextResponse } from 'next/server'
import { withMetrics } from '@/lib/metrics'
import { get } from '@/lib/collect/store'
import { hostServerDevice } from '@/lib/servers'

// Server sensors (temperatures + fans) — from the ipmi.thermal collector
// (Prometheus ipmi_exporter on the host, local BMC /dev/ipmi0).
//
// Network IPMI (lanplus) is not used: the BMC's dedicated port may be unplugged,
// in-band access through the host always works.
// The Proxmox host server (a site may describe several servers; the Dashboard switches between them itself).
// Response shape: { temps: [{name, value, unit, status}], fans: [{name, rpm, status}], error }.
export const dynamic = 'force-dynamic'

interface Thermal {
  temperatures?: { name: string; celsius: number; status: string }[]
  fans?: { name: string; rpm: number; status: string }[]
  error?: string
}

export const GET = withMetrics('/api/hardware', async () => {
  const entry = get<{ servers?: Record<string, Thermal> }>('ipmi.thermal')
  const d = entry?.data?.servers?.[hostServerDevice()]
  const body = {
    temps: (d?.temperatures ?? []).map(t => ({ name: t.name, value: t.celsius, unit: 'C', status: t.status })),
    fans: d?.fans ?? [],
    error: !entry ? 'the ipmi.thermal collector has not run yet' : (d?.error ?? null),
    ts: entry?.ts ?? null,
    stale: entry?.stale ?? true,
  }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
})
