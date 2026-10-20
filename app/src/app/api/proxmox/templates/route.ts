import { NextResponse } from 'next/server'
import { listCtTemplates, listCtDiskStorages, getNextVmid } from '@/lib/proxmoxPower'
import { requireRole } from '@/lib/auth'

// GET /api/proxmox/templates — {templates, storages, nextVmid}
// Uses the cc-power token (the CMDPower role extended with Datastore.Audit + ACL /storage).
// Templates from every storage with the vztmpl content type; storages — where a CT disk can go (rootdir).

export const dynamic = 'force-dynamic'

export async function GET() {
  const { error } = await requireRole('viewer')
  if (error) return error
  const node = process.env.PROXMOX_NODE ?? ''
  const [templates, storages, nextVmid] = await Promise.all([
    listCtTemplates(node),
    listCtDiskStorages(node),
    getNextVmid(),
  ])
  return NextResponse.json({ templates, storages, nextVmid })
}
