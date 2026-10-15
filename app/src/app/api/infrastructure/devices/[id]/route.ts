import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { parseDevice } from '@/lib/manualDevices'

// Правка и удаление оборудования, добавленного вручную (editor).
export const dynamic = 'force-dynamic'

const idOf = (s: string) => { const n = Number(s); return Number.isInteger(n) && n > 0 ? n : null }

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireRole('editor')
  if (error) return error
  const id = idOf(params.id)
  if (!id) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const parsed = parseDevice(await req.json().catch(() => ({})) as Record<string, unknown>)
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 })
  try { return NextResponse.json(await prisma.manualDevice.update({ where: { id }, data: parsed.data })) }
  catch { return NextResponse.json({ error: 'not found' }, { status: 404 }) }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireRole('editor')
  if (error) return error
  const id = idOf(params.id)
  if (!id) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  try { await prisma.manualDevice.delete({ where: { id } }); return NextResponse.json({ ok: true }) }
  catch { return NextResponse.json({ error: 'not found' }, { status: 404 }) }
}
