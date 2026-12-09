import { NextResponse } from 'next/server'
import { runFirewall } from '@/lib/firewall'
import { requireRole } from '@/lib/auth'
import { moduleOff } from '@/lib/moduleGuard'

export const dynamic = 'force-dynamic'

export async function POST() {
  const off = moduleOff('firewall')
  if (off) return off
  // admin only: this changes the live firewall on the gateway (editors prepare rules)
  const { error } = await requireRole('admin')
  if (error) return error

  const result = await runFirewall('rules-rollback')
  if (!result.ok) {
    return NextResponse.json(
      { error: 'rollback failed', stderr: result.stderr, code: result.code },
      { status: 500 },
    )
  }
  return NextResponse.json({ ok: true, output: result.stdout })
}
