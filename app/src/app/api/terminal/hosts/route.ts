import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { envHosts, listHosts, parseHost } from '@/lib/terminal/hosts'
import { moduleOff } from '@/lib/moduleGuard'

// Web terminal machines (admin): GET — list and recent sessions, POST — add a machine.
export const dynamic = 'force-dynamic'

export async function GET() {
  const off = moduleOff('terminal')
  if (off) return off
  const { error } = await requireRole('admin')
  if (error) return error
  const [hosts, sessions] = await Promise.all([listHosts(), prisma.terminalSession.findMany({ orderBy: { startedAt: 'desc' }, take: 30 })])
  return NextResponse.json({ hosts, sessions })
}

export async function POST(req: Request) {
  const off = moduleOff('terminal')
  if (off) return off
  const { session, error } = await requireRole('admin')
  if (error) return error
  const parsed = parseHost(await req.json().catch(() => ({})) as Record<string, unknown>)
  if (!parsed.data) return NextResponse.json({ error: parsed.error }, { status: 400 })
  if (envHosts().some((h) => h.alias === parsed.data!.alias) || await prisma.terminalHost.findUnique({ where: { alias: parsed.data.alias } })) {
    return NextResponse.json({ error: `"${parsed.data.alias}" already exists` }, { status: 409 })
  }
  return NextResponse.json(await prisma.terminalHost.create({ data: { ...parsed.data, createdBy: session.user?.name ?? null } }))
}
