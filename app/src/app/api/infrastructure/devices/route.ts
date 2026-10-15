import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { parseDevice } from '@/lib/manualDevices'

// Оборудование, добавленное вручную: GET — список (viewer), POST — добавить (editor).
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  return NextResponse.json(await prisma.manualDevice.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }))
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const parsed = parseDevice(await req.json().catch(() => ({})) as Record<string, unknown>)
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const row = await prisma.manualDevice.create({ data: { ...(parsed.data as { name: string }), createdBy: session.user?.name ?? null } })
  return NextResponse.json(row)
}
