import { NextResponse } from 'next/server'
import { getActiveAlerts, getRules, getSilences } from '@/lib/alertmanager'

// GET /api/alerts — {alerts, groups, silences}
// alerts: active/suppressed alerts from Alertmanager
// groups: all alerting rules from Prometheus
// silences: active + pending silences from Alertmanager (expired ones are filtered out)
//
// Public read (like /api/prometheus).
export const dynamic = 'force-dynamic'
export const revalidate = 10

export async function GET() {
  const [alerts, groups, allSilences] = await Promise.all([
    getActiveAlerts(),
    getRules(),
    getSilences(),
  ])
  const silences = allSilences.filter(s => s.status.state !== 'expired')
  return NextResponse.json({ alerts, groups, silences })
}
