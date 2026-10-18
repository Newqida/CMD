import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { runDiscovery, applyProposal, ignoreProposal, autoFillMode } from '@/lib/registry/discovery'
import { failure } from '../http'

// GET  /api/registry/discovery — current proposals and the auto-fill mode (viewer)
// POST /api/registry/discovery { key, action: apply|ignore } or { action: apply-all } — act on proposals (editor)
// PUT  /api/registry/discovery { mode: auto|manual } — the auto-fill mode (admin)
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  try {
    const { proposals, mode } = await runDiscovery()
    return NextResponse.json({ mode, proposals })
  } catch (err) { return failure(err) }
}

export async function POST(req: Request) {
  const { error } = await requireRole('editor')
  if (error) return error
  const b = (await req.json().catch(() => ({}))) as { key?: string; action?: string }
  try {
    const { proposals } = await runDiscovery()
    const pick = b.action === 'apply-all' ? proposals : proposals.filter((p) => p.key === b.key)
    if (pick.length === 0) return NextResponse.json({ error: 'no such proposal (already handled?)' }, { status: 404 })
    if (b.action === 'ignore') { await ignoreProposal(pick[0].key); return NextResponse.json({ ok: true }) }
    if (b.action !== 'apply' && b.action !== 'apply-all') return NextResponse.json({ error: 'action must be apply, apply-all or ignore' }, { status: 400 })
    const failed: string[] = []
    for (const p of pick) { try { await applyProposal(p) } catch (e) { failed.push(`${p.summary}: ${(e as Error).message}`) } }
    return NextResponse.json({ ok: failed.length === 0, applied: pick.length - failed.length, failed })
  } catch (err) { return failure(err) }
}

export async function PUT(req: Request) {
  const { error } = await requireRole('admin')
  if (error) return error
  const b = (await req.json().catch(() => ({}))) as { mode?: string }
  if (b.mode !== 'auto' && b.mode !== 'manual') return NextResponse.json({ error: 'mode must be auto or manual' }, { status: 400 })
  await prisma.appSetting.upsert({ where: { key: 'registryAutoFill' }, create: { key: 'registryAutoFill', value: b.mode }, update: { value: b.mode } })
  return NextResponse.json({ mode: await autoFillMode() })
}
