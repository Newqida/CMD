import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { loadProbes, setProbe, validTarget } from '@/lib/probes'

// ICMP checks of inventory devices.
//   GET — the list (any logged-in user)
//   PUT — { deviceId, target } sets the device's check, target null removes it (editor and above)
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  return NextResponse.json({ probes: await loadProbes() })
}

export async function PUT(req: NextRequest) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const body = (await req.json().catch(() => ({}))) as { deviceId?: unknown; target?: unknown }
  const deviceId = Number(body.deviceId)
  if (!Number.isInteger(deviceId) || deviceId <= 0) return NextResponse.json({ error: 'deviceId expected' }, { status: 400 })
  const target = body.target === null ? null : String(body.target ?? '').trim()
  if (target !== null && !validTarget(target)) return NextResponse.json({ error: 'target: an IPv4 address or a host name' }, { status: 400 })
  const dev = await prisma.device.findUnique({ where: { id: deviceId }, select: { name: true } })
  if (!dev) return NextResponse.json({ error: 'unknown device' }, { status: 404 })
  return NextResponse.json({ probes: await setProbe(deviceId, dev.name, target, session.user?.name ?? '?') })
}
