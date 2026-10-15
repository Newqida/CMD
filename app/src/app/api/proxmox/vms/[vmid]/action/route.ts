import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { getAllVMs, vmPowerAction, type PowerAction } from '@/lib/proxmox'
import { revalidateTag } from 'next/cache'
import { logger } from '@/lib/logger'

export const dynamic = 'force-dynamic'

const ALLOWED_ACTIONS: PowerAction[] = ['start', 'shutdown', 'reboot']
// Power actions are blocked for power.blockedVmids: the gateway (network/DNS for everything) and CMD itself —
// a self-shutdown would kill this request before the answer and Docker could not stop cleanly.
const BLOCKED_VMIDS = [100, 140]

export async function POST(
  req: Request,
  { params }: { params: { vmid: string } },
) {
  { const { error } = await requireRole('admin'); if (error) return error }
  const vmid = parseInt(params.vmid, 10)
  if (isNaN(vmid)) {
    return NextResponse.json({ error: 'Invalid vmid' }, { status: 400 })
  }
  if (BLOCKED_VMIDS.includes(vmid)) {
    const reason = vmid === 100
      ? 'SPOF gateway — power control disabled via UI'
      : 'CMD host — self-power actions disabled to avoid mid-request kill'
    return NextResponse.json({ error: `VMID ${vmid}: ${reason}` }, { status: 403 })
  }

  const body = await req.json().catch(() => null)
  const action = body?.action as PowerAction | undefined
  if (!action || !ALLOWED_ACTIONS.includes(action)) {
    return NextResponse.json(
      { error: `Invalid action. Allowed: ${ALLOWED_ACTIONS.join(', ')}` },
      { status: 400 },
    )
  }

  const node = process.env.PROXMOX_NODE ?? ''
  const vms = await getAllVMs(node)
  const vm = vms.find(v => v.vmid === vmid)
  if (!vm) {
    return NextResponse.json({ error: `VMID ${vmid} not found` }, { status: 404 })
  }

  if (action === 'start' && vm.status === 'running') {
    return NextResponse.json({ error: 'Already running' }, { status: 409 })
  }
  if ((action === 'shutdown' || action === 'reboot') && vm.status !== 'running') {
    return NextResponse.json({ error: 'Not running' }, { status: 409 })
  }

  const session = await getServerSession(authOptions)
  const user = session?.user?.name ?? 'anonymous'
  const result = await vmPowerAction(node, vmid, vm.type, action)
  if (!result.ok) {
    logger.warn({ audit: 'vm-power', user, vmid, action, type: vm.type, error: result.error }, 'power action failed')
    return NextResponse.json({ error: result.error }, { status: 500 })
  }
  logger.info({ audit: 'vm-power', user, vmid, action, type: vm.type, upid: result.upid }, 'power action triggered')
  revalidateTag('proxmox')
  return NextResponse.json({ ok: true, upid: result.upid })
}
