import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getAllVMs, vmDestroy } from '@/lib/proxmox'
import { revalidateTag } from 'next/cache'
import { logger } from '@/lib/logger'

// POST /api/proxmox/vms/[vmid]/destroy — НЕВОЗВРАТНО удалить CT/VM.
//
// Требования безопасности:
//   1. NextAuth session (не demo mode — middleware обходится demo, но
//      здесь мы явно проверяем session ещё раз, потому что destroy
//      — самое опасное действие в системе).
//   2. Header 'x-cc-danger: yes' — предотвращает случайный CSRF.
//   3. Body.confirm === `DESTROY ${vmid}` — точная фраза с VMID (юзер
//      должен буквально набрать номер того VM что убивает).
//   4. VM должен быть stopped — не даём force-destroy (нужно сначала
//      shutdown, чтобы избежать data loss в middle of write).
//   5. VMID НЕ в blocklist (100 gateway, 140 CMD).
//
// Аудит через logger.warn — событие остаётся в docker logs cc-app.

export const dynamic = 'force-dynamic'

const BLOCKED_VMIDS = [100, 140]
const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

export async function POST(
  req: Request,
  { params }: { params: { vmid: string } },
) {
  const vmid = parseInt(params.vmid, 10)
  if (isNaN(vmid)) {
    return NextResponse.json({ error: 'invalid vmid' }, { status: 400 })
  }

  // 1. Session
  const session = await getServerSession(authOptions)
  if (!session?.user?.name) {
    return NextResponse.json({ error: 'auth required' }, { status: 401 })
  }
  // Admin-only на destroy (в отличие от power actions которые доступны любому
  // залогиненному, т.к. они reversible).
  if (session.user.name !== ADMIN_USERNAME) {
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
  if (BLOCKED_VMIDS.includes(vmid)) {
    return NextResponse.json({
      error: `VMID ${vmid} in blocklist — cannot destroy critical infrastructure`,
    }, { status: 403 })
  }

  // Load VM
  const node = process.env.PROXMOX_NODE ?? ''
  const vms = await getAllVMs(node)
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

  revalidateTag('proxmox')
  return NextResponse.json({ ok: true, upid: result.upid, hostname: vm.name, vmid })
}
