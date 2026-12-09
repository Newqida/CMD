import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'
import { sshRun } from '@/lib/ssh'
import { moduleOff } from '@/lib/moduleGuard'

export const dynamic = 'force-dynamic'


// POST /api/firewall/rules/apply — collects enabled rules from the database and sends JSON as
// base64 on stdin to cc-firewall-cmd rules-apply.
export async function POST() {
  const off = moduleOff('firewall')
  if (off) return off
  // admin only: this changes the live firewall on the gateway (editors prepare rules)
  const { error } = await requireRole('admin')
  if (error) return error

  const rules = await prisma.firewallRule.findMany({
    where: { enabled: true },
    orderBy: [{ priority: 'asc' }, { id: 'asc' }],
    select: {
      srcIp: true,
      dstIp: true,
      proto: true,
      dport: true,
      action: true,
      comment: true,
    },
  })

  const json = JSON.stringify(rules)
  const b64 = Buffer.from(json).toString('base64')

  const result = await sshRun('gateway', 'rules-apply', { stdin: b64 })
  if (!result.ok) {
    return NextResponse.json(
      { error: 'apply failed', stderr: result.stderr, code: result.code },
      { status: 500 },
    )
  }
  return NextResponse.json({ ok: true, output: result.stdout, count: rules.length })
}
