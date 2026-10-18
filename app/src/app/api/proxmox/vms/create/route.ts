import { NextRequest, NextResponse } from 'next/server'
import { createLxc } from '@/lib/proxmoxPower'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { logger } from '@/lib/logger'

// POST /api/proxmox/vms/create — admin-only. Creates an LXC container.
// Body: CtCreateOpts (see lib/proxmox.ts).
// Returns {upid} — a task ID to follow progress via /api/proxmox/task/[upid].
//
// Permissions: cc-power token with the CMDPower role on /vms and /storage propagate.
// Scope: LXC only (qemu VMs need a separate endpoint with ISO handling).


export async function POST(req: NextRequest) {
  const session = await getServerSession(authOptions)
  if (session?.user?.role !== 'admin') {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 })
  }

  const b = body as {
    vmid?: number; hostname?: string; ostemplate?: string; storage?: string
    cores?: number; memoryMb?: number; diskGb?: number; vlan?: number
    ipCidr?: string; gateway?: string; password?: string; sshPublicKey?: string
    unprivileged?: boolean; onboot?: boolean; start?: boolean
  }

  // Whitelist + validate.
  if (!b.vmid || b.vmid < 100 || b.vmid > 9999) {
    return NextResponse.json({ error: 'vmid must be 100..9999' }, { status: 400 })
  }
  if (!b.hostname || !/^[a-z0-9][a-z0-9-]{0,62}$/i.test(b.hostname)) {
    return NextResponse.json({ error: 'hostname must be alphanum+hyphen, ≤63 chars' }, { status: 400 })
  }
  // volume ids as Proxmox lists them (storage:vztmpl/file.tar.zst) and a plain storage name — nothing else
  // reaches the API (no extra "key=value" or path pieces smuggled into the form parameters)
  if (typeof b.ostemplate !== 'string' || !/^[a-z0-9][a-z0-9_.-]*:vztmpl\/[\w.+-]+$/i.test(b.ostemplate)) {
    return NextResponse.json({ error: 'ostemplate must be <storage>:vztmpl/<file>' }, { status: 400 })
  }
  if (typeof b.storage !== 'string' || !/^[a-z0-9][a-z0-9_.-]{0,63}$/i.test(b.storage)) {
    return NextResponse.json({ error: 'storage must be a storage name' }, { status: 400 })
  }
  for (const k of ['vmid', 'cores', 'memoryMb', 'diskGb', 'vlan'] as const) {
    if (!Number.isInteger(b[k])) return NextResponse.json({ error: `${k} must be an integer` }, { status: 400 })
  }
  if (!b.cores || b.cores < 1 || b.cores > 32) {
    return NextResponse.json({ error: 'cores must be 1..32' }, { status: 400 })
  }
  if (!b.memoryMb || b.memoryMb < 128 || b.memoryMb > 65536) {
    return NextResponse.json({ error: 'memoryMb must be 128..65536' }, { status: 400 })
  }
  if (!b.diskGb || b.diskGb < 2 || b.diskGb > 500) {
    return NextResponse.json({ error: 'diskGb must be 2..500' }, { status: 400 })
  }
  if (b.vlan === undefined || b.vlan < 0 || b.vlan > 4094) {
    return NextResponse.json({ error: 'vlan must be 0..4094' }, { status: 400 })
  }
  if (!b.password || b.password.length < 5) {
    return NextResponse.json({ error: 'password required (≥5 chars per PVE)' }, { status: 400 })
  }

  // ip and gw go into the comma-separated net0 string: anything but an address would add options (bridge=…)
  const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/
  if (b.ipCidr !== undefined && b.ipCidr !== '' && b.ipCidr !== 'dhcp' && !(typeof b.ipCidr === 'string' && /^(\d{1,3}\.){3}\d{1,3}\/\d{1,2}$/.test(b.ipCidr))) {
    return NextResponse.json({ error: 'ipCidr must be dhcp or a.b.c.d/N' }, { status: 400 })
  }
  if (b.gateway !== undefined && b.gateway !== '' && !(typeof b.gateway === 'string' && IPV4.test(b.gateway))) {
    return NextResponse.json({ error: 'gateway must be a.b.c.d' }, { status: 400 })
  }
  if (b.sshPublicKey !== undefined && (typeof b.sshPublicKey !== 'string' || b.sshPublicKey.length > 16_384)) {
    return NextResponse.json({ error: 'sshPublicKey must be text' }, { status: 400 })
  }

  const node = process.env.PROXMOX_NODE ?? ''
  const result = await createLxc(node, {
    vmid:         b.vmid,
    hostname:     b.hostname,
    ostemplate:   b.ostemplate,
    storage:      b.storage,
    cores:        b.cores,
    memoryMb:     b.memoryMb,
    diskGb:       b.diskGb,
    vlan:         b.vlan,
    ipCidr:       b.ipCidr || undefined,
    gateway:      b.gateway || undefined,
    password:     b.password,
    sshPublicKey: b.sshPublicKey,
    unprivileged: b.unprivileged !== false,
    onboot:       b.onboot === true,
    start:        b.start === true,
  })

  const user = session?.user?.name ?? 'anonymous'
  if (!result.ok) {
    logger.warn({ audit: 'vm-create', user, vmid: b.vmid, hostname: b.hostname, error: result.error }, 'create failed')
    return NextResponse.json({ error: result.error }, { status: 400 })
  }
  logger.warn({
    audit:    'vm-create',
    user,
    vmid:     b.vmid,
    hostname: b.hostname,
    vlan:     b.vlan,
    cores:    b.cores,
    memoryMb: b.memoryMb,
    diskGb:   b.diskGb,
    upid:     result.upid,
  }, 'vm-create triggered')
  return NextResponse.json({ upid: result.upid, vmid: b.vmid })
}
