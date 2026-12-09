import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { checkRule } from '@/lib/firewallRules'
import { moduleOff } from '@/lib/moduleGuard'

export const dynamic = 'force-dynamic'

// GET — everyone may read (editors may edit)
export async function GET() {
  const off = moduleOff('firewall')
  if (off) return off
  const { error } = await requireRole('viewer')
  if (error) return error
  const rules = await prisma.firewallRule.findMany({
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
  })
  return NextResponse.json({ rules })
}

// POST — editor+
export async function POST(req: NextRequest) {
  const off = moduleOff('firewall')
  if (off) return off
  const { session, error } = await requireRole('editor')
  if (error) return error

  const body = await req.json().catch(() => ({}))
  const v = checkRule(body, false)
  if (v.error !== undefined) return NextResponse.json({ error: v.error }, { status: 400 })

  const rule = await prisma.firewallRule.create({
    data: {
      ...(v.data as { srcIp: string | null; dstIp: string | null; proto: string; dport: string | null; action: string; comment: string | null; priority: number; enabled: boolean }),
      createdBy: session.user.name ?? session.user.id,
    },
  })
  return NextResponse.json({ rule })
}
