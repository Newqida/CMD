import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentGate } from '@/lib/agentAccess'
import { listGuests } from '@/lib/proxmox'
import { remoteTarget, remoteGuestAction, GUEST_ACTIONS, type GuestAction } from '@/lib/pveRemote'
import { logger } from '@/lib/logger'

// POST /api/servers/<id>/guests/<vmid> { action } — start, shut down, reboot or stop a guest of an agent's
// Proxmox, through the tunnel. Admin with control of that site only; every attempt is in the audit log with
// the server's name, so it cannot be mistaken for an action on this installation's own Proxmox.
export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: Promise<{ id: string; vmid: string }> }) {
  { const { error } = await requireRole('admin'); if (error) return error }
  const { id, vmid: raw } = await params
  const gate = await agentGate(id)
  if (!gate.ok) return NextResponse.json({ error: 'not available' }, { status: gate.status })
  if (!gate.mayControl) return NextResponse.json({ error: 'you may look at this server but not act on it' }, { status: 403 })

  const vmid = Number(raw)
  if (!Number.isInteger(vmid) || vmid < 100) return NextResponse.json({ error: 'invalid vmid' }, { status: 400 })
  const body = await req.json().catch(() => null) as { action?: string } | null
  const action = body?.action as GuestAction | undefined
  if (!action || !GUEST_ACTIONS.includes(action)) {
    return NextResponse.json({ error: `action must be one of ${GUEST_ACTIONS.join(', ')}` }, { status: 400 })
  }

  const remote = await remoteTarget(gate.agent.id)
  if (!remote.ok) return NextResponse.json({ error: `this server's Proxmox is not connected (${remote.reason})` }, { status: 409 })

  // fresh from Proxmox: the current state decides what makes sense
  const guest = (await listGuests(remote.target).catch(() => [])).find((g) => g.vmid === vmid)
  if (!guest) return NextResponse.json({ error: `VMID ${vmid} is not on this server` }, { status: 404 })
  if (action === 'start' && guest.status === 'running') return NextResponse.json({ error: 'already running' }, { status: 409 })
  if (action !== 'start' && guest.status !== 'running') return NextResponse.json({ error: 'not running' }, { status: 409 })

  const audit = { audit: 'agent-guest-power', user: gate.user, server: gate.agent.hostname, vmid, type: guest.type, action }
  const result = await remoteGuestAction(remote.target, vmid, guest.type, action)
  if (!result.ok) {
    logger.warn({ ...audit, error: result.error }, 'guest action on an agent server failed')
    return NextResponse.json({ error: result.error }, { status: 502 })
  }
  logger.warn({ ...audit, upid: result.upid }, 'guest action on an agent server')
  return NextResponse.json({ ok: true, upid: result.upid })
}
