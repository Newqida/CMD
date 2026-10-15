import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const PROTOS = ['tcp', 'udp', 'icmp', 'any'] as const
const ACTIONS = ['ACCEPT', 'DROP', 'REJECT'] as const
const IP_RE = /^(\d{1,3}\.){3}\d{1,3}(\/\d{1,2})?$/
const PORT_RE = /^\d{1,5}(:\d{1,5})?$/

function validate(body: Record<string, unknown>): string | null {
  if (body.srcIp && typeof body.srcIp === 'string' && !IP_RE.test(body.srcIp))
    return 'srcIp must be IPv4 or CIDR'
  if (body.dstIp && typeof body.dstIp === 'string' && !IP_RE.test(body.dstIp))
    return 'dstIp must be IPv4 or CIDR'
  if (body.proto && !PROTOS.includes(body.proto as (typeof PROTOS)[number]))
    return `proto must be one of ${PROTOS.join(', ')}`
  if (body.dport && typeof body.dport === 'string' && !PORT_RE.test(body.dport))
    return 'dport must be "80" or "1000:2000"'
  if (body.action && !ACTIONS.includes(body.action as (typeof ACTIONS)[number]))
    return `action must be one of ${ACTIONS.join(', ')}`
  if (body.comment && typeof body.comment === 'string' && body.comment.length > 200)
    return 'comment too long (max 200)'
  return null
}

// GET — все могут читать (editor может редактировать)
export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  const rules = await prisma.firewallRule.findMany({
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
  })
  return NextResponse.json({ rules })
}

// POST — editor+
export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('editor')
  if (error) return error

  const body = await req.json().catch(() => ({}))
  const v = validate(body)
  if (v) return NextResponse.json({ error: v }, { status: 400 })

  const rule = await prisma.firewallRule.create({
    data: {
      srcIp: body.srcIp ?? null,
      dstIp: body.dstIp ?? null,
      proto: body.proto ?? 'any',
      dport: body.dport ?? null,
      action: body.action ?? 'ACCEPT',
      comment: body.comment ?? null,
      priority: typeof body.priority === 'number' ? body.priority : 100,
      enabled: body.enabled !== false,
      createdBy: session.user.name ?? session.user.id,
    },
  })
  return NextResponse.json({ rule })
}
