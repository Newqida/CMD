import { NextResponse } from 'next/server'
import { listCtTemplates, getNextVmid } from '@/lib/proxmox'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

// GET /api/proxmox/templates — {templates, nextVmid}
// Uses the cc-power token (the CMDPower role extended with Datastore.Audit + ACL /storage).
// Templates only on the storage that has the vztmpl content type.

export const dynamic = 'force-dynamic'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const node = process.env.PROXMOX_NODE ?? ''
  const [templates, nextVmid] = await Promise.all([
    listCtTemplates(node, 'Data'),
    getNextVmid(),
  ])
  return NextResponse.json({ templates, nextVmid })
}
