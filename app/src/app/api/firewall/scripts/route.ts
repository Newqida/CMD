import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { runFirewall, parseScripts } from '@/lib/firewall'

// GET /api/firewall/scripts — {path → content} for the firewall scripts the gateway lists in SCRIPTS (/etc/default/cc-firewall-cmd).
// Admin-only, read-only. Does not show .bak files.

const ADMIN_USERNAME = process.env.ADMIN_USERNAME ?? 'admin'

async function requireAdmin(): Promise<boolean> {
  const s = await getServerSession(authOptions)
  return s?.user?.name === ADMIN_USERNAME
}

export const dynamic = 'force-dynamic'

export async function GET() {
  if (!await requireAdmin()) {
    return NextResponse.json({ error: 'admin only' }, { status: 403 })
  }
  const res = await runFirewall('scripts')
  if (!res.ok) {
    return NextResponse.json({ error: res.stderr || 'ssh failed', code: res.code }, { status: 502 })
  }
  return NextResponse.json({ files: parseScripts(res.stdout) })
}
