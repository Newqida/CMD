import { NextResponse } from 'next/server'
import { runFirewall } from '@/lib/firewall'
import { requireRole } from '@/lib/auth'
import { moduleOff } from '@/lib/moduleGuard'

export const dynamic = 'force-dynamic'

export async function GET() {
  const off = moduleOff('firewall')
  if (off) return off
  const { error } = await requireRole('viewer')
  if (error) return error

  const result = await runFirewall('rules-status')
  if (!result.ok) {
    return NextResponse.json(
      { error: 'status failed', stderr: result.stderr, code: result.code },
      { status: 500 },
    )
  }

  // Parse key=value output
  const parsed: Record<string, string> = {}
  for (const line of result.stdout.split('\n')) {
    const m = line.match(/^(\w+)=(.*)$/)
    if (m) parsed[m[1]] = m[2]
  }
  return NextResponse.json({
    chainPresent: parsed.chain_present === 'true',
    ruleCount: Number(parsed.rule_count ?? 0),
    backupPresent: parsed.backup_present === 'true',
    backupAgeSeconds: Number(parsed.backup_age_s ?? 0),
  })
}
