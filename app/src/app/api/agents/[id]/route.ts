import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl, requireUnlimited } from '@/lib/accessAdmin'
import { agentSite, revokeAgent, updateAgent } from '@/lib/agents'
import { prisma } from '@/lib/prisma'
import { PLATFORM } from '@/lib/guestHosts'

// DELETE /api/agents/<id> — refuse this agent from now on (a lost or decommissioned server). Admin.
// The row stays: the history of the server is worth keeping, and the hostname can enrol again.
export const dynamic = 'force-dynamic'

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  const done = await revokeAgent(id, session.user.name ?? session.user.id)
  if (!done) return NextResponse.json({ error: 'not found or already revoked' }, { status: 404 })
  return NextResponse.json({ ok: true })
}

// PATCH /api/agents/<id> — give the server a name of its own, move it to another location, or move it to
// another site, or say which machine a CT or a VM runs on. Admin; moving between sites needs control of both.
// Everything else about an agent is what the agent itself reports, so nothing else here is editable.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const { id } = await params
  let body: { name?: unknown; site?: unknown; siteId?: unknown; runsOnId?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'expected a JSON body' }, { status: 400 })
  }
  const patch: { name?: string | null; site?: string | null } = {}
  for (const key of ['name', 'site'] as const) {
    const v = body[key]
    if (v === undefined) continue
    if (v !== null && typeof v !== 'string') return NextResponse.json({ error: `${key} must be a string` }, { status: 400 })
    if (typeof v === 'string' && v.length > 80) return NextResponse.json({ error: `${key} is too long` }, { status: 400 })
    patch[key] = v
  }
  // moving a server between sites: the admin must control the one it leaves and the one it arrives in
  let siteId: number | null | undefined
  if (body.siteId !== undefined) {
    siteId = body.siteId === null ? null : Number(body.siteId)
    if (siteId !== null && !Number.isSafeInteger(siteId)) return NextResponse.json({ error: 'bad siteId' }, { status: 400 })
    const scope = await adminScope(session.user.id)
    const current = await agentSite(id)
    if (current !== undefined) {
      const denied = requireSiteControl(scope, current) ?? (siteId === null ? requireUnlimited(scope) : requireSiteControl(scope, siteId))
      if (denied) return denied
    }
  }
  // the machine a CT or a VM runs on: another live server, or the machine CMD runs on
  let runsOnId: string | null | undefined
  if (body.runsOnId !== undefined) {
    runsOnId = body.runsOnId === null || body.runsOnId === '' ? null : typeof body.runsOnId === 'string' ? body.runsOnId : undefined
    if (runsOnId === undefined) return NextResponse.json({ error: 'bad runsOnId' }, { status: 400 })
    if (runsOnId === id) return NextResponse.json({ error: 'a server does not run on itself' }, { status: 400 })
    if (runsOnId && runsOnId !== PLATFORM && !(await prisma.agent.findFirst({ where: { id: runsOnId, revokedAt: null }, select: { id: true } }))) {
      return NextResponse.json({ error: 'no such server' }, { status: 400 })
    }
  }
  const done = await updateAgent(id, { ...patch, ...(siteId === undefined ? {} : { siteId }), ...(runsOnId === undefined ? {} : { runsOnId }) })
  if (!done) return NextResponse.json({ error: 'not found or nothing to change' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
