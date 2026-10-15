import { NextResponse } from 'next/server'
import { listCtTemplates, getNextVmid } from '@/lib/proxmox'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

// GET /api/proxmox/templates — {templates, nextVmid}
// Использует cc-power token (роль CMDPower расширена Datastore.Audit + ACL /storage).
// Templates только на storage "Data" — там vztmpl content type.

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
