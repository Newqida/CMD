import { NextRequest, NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { loadRules, saveRules, validateRules } from '@/lib/alertRules'

// CMD alert rules (Events → Alerts). Evaluated by the cmd-alerts collector; state — normal.cmdAlerts.
//   GET — the rule list (any logged-in user)
//   PUT — { rules: [...] }: validate and replace the whole list (editor and above)
export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  return NextResponse.json({ rules: await loadRules() })
}

export async function PUT(req: NextRequest) {
  const { session, error } = await requireRole('editor')
  if (error) return error
  const body = await req.json().catch(() => ({})) as { rules?: unknown }
  const res = validateRules(body.rules)
  if ('error' in res) return NextResponse.json({ error: res.error }, { status: 400 })
  await saveRules(res.value, session.user?.name ?? '?')
  return NextResponse.json({ rules: res.value })
}
