import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { promError, seriesOf } from '@/lib/alertRules'

// POST { query } — run a PromQL query once and return up to 20 series: a "Check" button in the rule
// and metric forms. Read-only for Prometheus, but it is an arbitrary query, so editor and above.
export const dynamic = 'force-dynamic'

// A heavy query must not tie up Prometheus: it stops after QUERY_TIMEOUT_SEC, and only a few checks run at once.
const QUERY_TIMEOUT_SEC = 5
const MAX_RUNNING = 3
let running = 0

export async function POST(req: NextRequest) {
  const { error } = await requireRole('editor')
  if (error) return error
  const body = await req.json().catch(() => ({})) as { query?: unknown }
  const q = typeof body.query === 'string' ? body.query.trim() : ''
  if (!q || q.length > 500) return NextResponse.json({ error: 'query is required (up to 500 characters)' }, { status: 400 })
  if (running >= MAX_RUNNING) return NextResponse.json({ error: 'too many checks at once, try again' }, { status: 429 })
  running++
  try {
    const rows = await seriesOf(q, QUERY_TIMEOUT_SEC)
    return NextResponse.json({
      count: rows.length,
      series: rows.slice(0, 20).map((r) => ({
        labels: Object.fromEntries(Object.entries(r.metric).filter(([k]) => k !== '__name__')),
        value: Number(r.value[1]),
      })),
    })
  } catch (e) {
    return NextResponse.json({ error: promError(e) }, { status: 400 })
  } finally {
    running--
  }
}
