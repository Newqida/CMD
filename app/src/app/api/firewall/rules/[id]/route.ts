import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { checkRule } from '@/lib/firewallRules'
import { moduleOff } from '@/lib/moduleGuard'

export const dynamic = 'force-dynamic'

export async function PATCH(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const off = moduleOff('firewall')
  if (off) return off
  const params = await props.params
  const { error } = await requireRole('editor')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const body = await req.json().catch(() => ({}))
  const v = checkRule(body, true)
  if (v.error !== undefined) return NextResponse.json({ error: v.error }, { status: 400 })
  if (Object.keys(v.data).length === 0) return NextResponse.json({ error: 'No changes' }, { status: 400 })

  const rule = await prisma.firewallRule.update({ where: { id }, data: v.data })
  return NextResponse.json({ rule })
}

export async function DELETE(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const off = moduleOff('firewall')
  if (off) return off
  const params = await props.params
  const { error } = await requireRole('editor')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const { count } = await prisma.firewallRule.deleteMany({ where: { id } })
  if (count === 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
