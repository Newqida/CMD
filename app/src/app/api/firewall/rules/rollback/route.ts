import { NextResponse } from 'next/server'
import { runFirewall } from '@/lib/firewall'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

export async function POST() {
  const { error } = await requireRole('editor')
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
