import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

// Удалить машину веб-терминала, добавленную с сайта (admin). Машины из .env отсюда не удаляются.
export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const { error } = await requireRole('admin')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  try { await prisma.terminalHost.delete({ where: { id } }); return NextResponse.json({ ok: true }) }
  catch { return NextResponse.json({ error: 'not found' }, { status: 404 }) }
}
