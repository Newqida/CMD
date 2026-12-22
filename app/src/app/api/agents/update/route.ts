import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { askUpdate } from '@/lib/agentUpdate'
import { logger } from '@/lib/logger'

// POST /api/agents/update { ids: [...] } — asks these servers to bring their agent up to date (lib/agentUpdate.ts). The
// hub only writes the wish down: each agent hears it with its next report and starts its own updater. Admin with
// control of every site named; audited.
export const dynamic = 'force-dynamic'

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const ids = ((await req.json().catch(() => null)) as { ids?: unknown } | null)?.ids
  if (!Array.isArray(ids) || !ids.length || ids.length > 500 || !ids.every((x) => typeof x === 'string')) return NextResponse.json({ error: 'expected { ids: [...] }' }, { status: 400 })
  for (const id of ids as string[]) {
    const gate = await agentGate(id)
    if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
    if (!gate.mayControl) return NextResponse.json({ error: 'you may look at this server but not act on it' }, { status: 403 })
  }
  const user = session.user.name ?? session.user.id
  const asked = await askUpdate(ids as string[], user)
  logger.warn({ audit: 'agent-update', user, asked }, 'agent update asked for')
  return NextResponse.json({ asked })
}
