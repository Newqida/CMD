import { NextResponse } from 'next/server'
import { withMetrics } from '@/lib/metrics'
import { get } from '@/lib/collect/store'

// Датчики IPMI (температуры + вентиляторы) — из коллектора ipmi.thermal
// (Prometheus ipmi_exporter на хосте, локальный BMC /dev/ipmi0).
//
// До 2026-10-05 здесь был `ipmitool lanplus` в iDRAC <ip> — iDRAC в режиме
// dedicated, порт не подключён, UDP 623 не отвечал → маршрут всегда отдавал error.
// Формат ответа сохранён: { temps: [{name, value, unit, status}], fans: [{name, rpm, status}], error }.
export const dynamic = 'force-dynamic'

interface Thermal {
  temperatures?: { name: string; celsius: number; status: string }[]
  fans?: { name: string; rpm: number; status: string }[]
  error?: string
}

export const GET = withMetrics('/api/hardware', async () => {
  const entry = get<Thermal>('ipmi.thermal')
  const d = entry?.data
  const body = {
    temps: (d?.temperatures ?? []).map(t => ({ name: t.name, value: t.celsius, unit: 'C', status: t.status })),
    fans: d?.fans ?? [],
    error: !entry ? 'коллектор ipmi.thermal ещё не отработал' : (d?.error ?? null),
    ts: entry?.ts ?? null,
    stale: entry?.stale ?? true,
  }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
})
