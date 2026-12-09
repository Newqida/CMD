import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { moduleOff } from '@/lib/moduleGuard'

// Remove a web terminal machine added in the UI (admin). Machines from .env cannot be removed here.
export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, props: { params: Promise<{ id: string }> }) {
  const off = moduleOff('terminal')
  if (off) return off
  const params = await props.params
  const { error } = await requireRole('admin')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  try { await prisma.terminalHost.delete({ where: { id } }); return NextResponse.json({ ok: true }) }
  catch { return NextResponse.json({ error: 'not found' }, { status: 404 }) }
}
