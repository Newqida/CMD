import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const PROTOS = ['tcp', 'udp', 'icmp', 'any'] as const
const ACTIONS = ['ACCEPT', 'DROP', 'REJECT'] as const
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/
const PORT_RE = /^\d{1,5}(:\d{1,5})?$/

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('editor')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const body = await req.json().catch(() => ({}))
  const update: Record<string, unknown> = {}

  if ('srcIp' in body) {
    if (body.srcIp !== null && !IP_RE.test(body.srcIp))
      return NextResponse.json({ error: 'bad srcIp' }, { status: 400 })
    update.srcIp = body.srcIp
  }
  if ('dstIp' in body) {
    if (body.dstIp !== null && !IP_RE.test(body.dstIp))
      return NextResponse.json({ error: 'bad dstIp' }, { status: 400 })
    update.dstIp = body.dstIp
  }
  if ('proto' in body) {
    if (!PROTOS.includes(body.proto))
      return NextResponse.json({ error: 'bad proto' }, { status: 400 })
    update.proto = body.proto
  }
  if ('dport' in body) {
    if (body.dport !== null && !PORT_RE.test(body.dport))
      return NextResponse.json({ error: 'bad dport' }, { status: 400 })
    update.dport = body.dport
  }
  if ('action' in body) {
    if (!ACTIONS.includes(body.action))
      return NextResponse.json({ error: 'bad action' }, { status: 400 })
    update.action = body.action
  }
  if ('comment' in body) update.comment = body.comment
  if ('priority' in body && typeof body.priority === 'number') update.priority = body.priority
  if ('enabled' in body) update.enabled = !!body.enabled

  const rule = await prisma.firewallRule.update({ where: { id }, data: update })
  return NextResponse.json({ rule })
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('editor')
  if (error) return error
  const id = Number(params.id)
  if (!Number.isFinite(id)) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  await prisma.firewallRule.delete({ where: { id } }).catch(() => null)
  return NextResponse.json({ ok: true })
}
