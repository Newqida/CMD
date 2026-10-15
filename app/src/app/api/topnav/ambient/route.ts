import { NextResponse } from 'next/server'
import { readdirSync, statSync } from 'fs'
import { join } from 'path'
import { queryInstant, PROM_QUERIES } from '@/lib/prometheus'
import { unstable_cache } from 'next/cache'
import { get } from '@/lib/collect/store'

// Ambient pills для TopNav в Japan preset. Один endpoint → один poll на клиенте,
// чтобы не плодить 3 отдельных request'a.
//
//   backupAgeSec  — секунд с последнего успешного pg_dump в /backups
//   hostAmbientC  — Ambient Temp с IPMI (комнатная температура)
//   hostCpuAvgPct — средний CPU% по всему кластеру (для "пульса")
//
// Все три опциональны — если один источник упал, остальные всё равно приезжают.
// Cache 15s: короткий, чтобы pill дышал; но не бомбит IPMI/Prometheus.

export const dynamic = 'force-dynamic'

const BACKUP_DIR = '/backups'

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
    // Берём newest mtime, avoid full sort — линейный min.
    let newest = 0
    for (const f of files) {
      const m = statSync(join(BACKUP_DIR, f)).mtimeMs
      if (m > newest) newest = m
    }
    return Math.round((Date.now() - newest) / 1000)
  } catch { return null }
}

async function readHostAmbientC(): Promise<number | null> {
  // Из коллектора ipmi.thermal (Prometheus ipmi_exporter). Раньше — внутренний вызов
  // /api/hardware и поиск в `temperatures`, а маршрут отдавал `temps` (и iDRAC по сети
  // не отвечал) — Ambient в шапке не показывался никогда. Исправлено 2026-10-05.
  const d = get<{ temperatures?: { name: string; celsius: number }[] }>('ipmi.thermal')?.data
  const ambient = d?.temperatures?.find(t => t.name.toLowerCase().includes('ambient'))
  return typeof ambient?.celsius === 'number' ? Math.round(ambient.celsius) : null
}

async function readHostCpuAvg(): Promise<number | null> {
  try {
    const series = await queryInstant(PROM_QUERIES.cpuAvgAll)
    const v = series[0]?.samples[0]?.value
    return typeof v === 'number' ? Math.round(v * 10) / 10 : null
  } catch { return null }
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

export async function GET() {
  const data = await getCached()
  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'public, max-age=10, s-maxage=15, stale-while-revalidate=30' },
  })
}
