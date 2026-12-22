import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { deviceCard } from '@/lib/registry/store'
import { loadProbes } from '@/lib/probes'
import { switchOfDevice } from '@/lib/switchPage'
import { failure } from '../../http'

// GET /api/registry/device-card/<id> — one device with place, interfaces (and where each cable goes),
// components and its journal (viewer).
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, props: { params: Promise<{ id: string }> }) {
  const { error } = await requireRole('viewer')
  if (error) return error
  const id = Number((await props.params).id)
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'not found' }, { status: 404 })
  try {
    const card = await deviceCard(id) as { role: string; slug: string; serial: string | null } | null
    const pinged = (await loadProbes()).some((p) => p.deviceId === id)
    return card ? NextResponse.json({ ...card, pinged, switchId: card.role === 'switch' ? await switchOfDevice(card) : null }) : NextResponse.json({ error: 'not found' }, { status: 404 })
  } catch (err) { return failure(err) }
}
