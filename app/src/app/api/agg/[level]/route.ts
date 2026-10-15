import { NextResponse } from 'next/server'
import type { AggSnapshot, Level } from '@/lib/agg'
import { snapshot } from '@/lib/collect/store'

// Snapshot метрик из памяти cc-app (коллекторы src/lib/collect, бывший aggregator).
// Раньше — прокси к aggregator с кэшем 5s; теперь чтение Map, кэш не нужен.

export const dynamic = 'force-dynamic'

const VALID: Level[] = ['fast', 'normal', 'ipmi', 'slow', 'all']

export async function GET(_req: Request, { params }: { params: Promise<{ level: string }> }) {
  const { level } = await params
  if (!VALID.includes(level as Level)) {
    return NextResponse.json({ error: `invalid level: ${level}` }, { status: 400 })
  }
  const snap: AggSnapshot = { ts: new Date().toISOString(), level: level as Level, entries: snapshot(level as Level) }
  return NextResponse.json(snap)
}
