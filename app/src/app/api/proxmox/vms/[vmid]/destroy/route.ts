import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { listGuests } from '@/lib/proxmox'
import { vmDestroy } from '@/lib/proxmoxPower'
import { logger } from '@/lib/logger'
import { loadInventory } from '@/lib/inventory'

// POST /api/proxmox/vms/[vmid]/destroy — IRREVERSIBLY delete a CT/VM.
//
// Safety requirements:
//   1. NextAuth session (not demo mode — demo bypasses the proxy (src/proxy.ts), but
//      here the session is checked explicitly again, because destroy
//      is the most dangerous action in the system).
//   2. Header 'x-cc-danger: yes' — prevents accidental CSRF.
//   3. Body.confirm === `DESTROY ${vmid}` — the exact phrase with the VMID (the user
//      must literally type the number of the VM being destroyed).
//   4. The VM must be stopped — no force-destroy (shut it down first
//      to avoid data loss in the middle of a write).
//   5. VMID NOT in the blocklist (gateway, CMD).
//
// Audit via logger.warn — the event stays in docker logs cc-app.

export const dynamic = 'force-dynamic'


export async function POST(req: Request, props: { params: Promise<{ vmid: string }> }) {
  const params = await props.params
  const vmid = parseInt(params.vmid, 10)
  if (isNaN(vmid)) {
    return NextResponse.json({ error: 'invalid vmid' }, { status: 400 })
  }

  // 1. Session
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) {
    return NextResponse.json({ error: 'auth required' }, { status: 401 })
  }
  // Admin-only for destroy (unlike power actions, which any logged-in
  // user may run, because they are reversible).
  if (session.user.role !== 'admin') {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }

  // 2. Danger header
  if (req.headers.get('x-cc-danger') !== 'yes') {
    return NextResponse.json({ error: 'missing x-cc-danger: yes header' }, { status: 400 })
  }

  // 3. Confirmation phrase
  const body = await req.json().catch(() => null)
  const confirm = body?.confirm
  const expected = `DESTROY ${vmid}`
  if (confirm !== expected) {
    return NextResponse.json({
      error: 'confirmation phrase mismatch',
      hint:  `body.confirm must equal "${expected}" verbatim`,
    }, { status: 400 })
  }

  // 5. Blocklist
  if (loadInventory().power.blockedVmids.includes(vmid)) {
    return NextResponse.json({
      error: `VMID ${vmid} in blocklist — cannot destroy critical infrastructure`,
    }, { status: 403 })
  }

  // Load VM
  const node = process.env.PROXMOX_NODE ?? ''
  const vms = await listGuests()   // fresh from Proxmox: the status decides what is allowed
  const vm = vms.find(v => v.vmid === vmid)
  if (!vm) {
    return NextResponse.json({ error: `VMID ${vmid} not found` }, { status: 404 })
  }

  // 4. Must be stopped
  if (vm.status === 'running') {
    return NextResponse.json({
      error: 'VM is running — shutdown first (safety, avoids data loss)',
    }, { status: 409 })
  }

  logger.warn({
    audit: 'vm-destroy',
    user:  session.user.name,
    vmid,
    hostname: vm.name,
    type: vm.type,
  }, `destroying ${vm.type} ${vmid} (${vm.name})`)

  const result = await vmDestroy(node, vmid, vm.type)
  if (!result.ok) {
    logger.error({ audit: 'vm-destroy-failed', vmid, error: result.error }, 'destroy failed')
    return NextResponse.json({ error: result.error }, { status: 500 })
  }

  return NextResponse.json({ ok: true, upid: result.upid, hostname: vm.name, vmid })
}
