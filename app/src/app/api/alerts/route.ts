import { NextResponse } from 'next/server'
import { getActiveAlerts, getRules, getSilences } from '@/lib/alertmanager'

// GET /api/alerts — {alerts, groups, silences}
// alerts: active/suppressed alerts из Alertmanager
// groups: все alerting rules из Prometheus
// silences: active + pending silences из Alertmanager (expired фильтруются)
//
// Публичный read (matches /api/prometheus).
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
