import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { buildNetMap, saveNodePositions, resetNodePositions } from '@/lib/netmap'

// GET    /api/netmap — the network graph (lib/netmap.ts) with positions. Any signed-in user.
// PUT    /api/netmap {positions: [{id, x, y}]} — editor: remember where nodes were dragged.
// DELETE /api/netmap — editor: forget all dragged positions (back to the automatic layout).
export const dynamic = 'force-dynamic'

const MAX_NODES = 500
const ID = /^[a-z]+(:[\w.-]+)?$/i

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  try {
    return NextResponse.json(await buildNetMap())
  } catch (e) {
    logger.error({ err: (e as Error).message }, 'netmap build failed')
    return NextResponse.json({ error: 'netmap failed' }, { status: 500 })
  }
}

export async function PUT(req: Request) {
  const { error } = await requireRole('editor')
  if (error) return error
  const body = await req.json().catch(() => null) as { positions?: unknown } | null
  const list = Array.isArray(body?.positions) ? body.positions : null
  if (!list || list.length > MAX_NODES) return NextResponse.json({ error: 'positions: an array' }, { status: 400 })
  const clean: { id: string; x: number; y: number }[] = []
  for (const p of list as { id?: unknown; x?: unknown; y?: unknown }[]) {
    if (typeof p.id !== 'string' || !ID.test(p.id) || typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
      return NextResponse.json({ error: 'bad position' }, { status: 400 })
    }
    clean.push({ id: p.id, x: Math.round(p.x), y: Math.round(p.y) })
  }
  await saveNodePositions(clean)
  return NextResponse.json({ ok: true })
}

export async function DELETE() {
  const { error } = await requireRole('editor')
  if (error) return error
  await resetNodePositions()
  return NextResponse.json({ ok: true })
}
