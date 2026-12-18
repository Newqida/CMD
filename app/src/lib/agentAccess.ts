// Who may look at, and who may act on, one server that reports through an agent. The same rules as the
// rest of CMD: a role says what kind of thing a person may do, a UserAccess row says where (lib/access.ts).

import { getServerSession } from 'next-auth'
import { authOptions, hasRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { accessOf, canSeeSite, canControlSite } from '@/lib/access'

export interface AgentRef { id: string; hostname: string; name: string | null; os: string | null; siteId: number | null }

export type AgentGate =
  | { ok: true; agent: AgentRef; user: string; mayControl: boolean }
  | { ok: false; status: 401 | 403 | 404 }

export async function agentGate(id: string): Promise<AgentGate> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return { ok: false, status: 401 }
  const row = await prisma.agent.findUnique({ where: { id }, select: { id: true, hostname: true, name: true, os: true, siteRefId: true, revokedAt: true } })
  if (!row || row.revokedAt) return { ok: false, status: 404 }
  const access = await accessOf(session.user.id)
  // a server that is not visible answers like one that does not exist
  if (!canSeeSite(access, row.siteRefId)) return { ok: false, status: 404 }
  const mayControl = Boolean(session.user.role && hasRole(session.user.role, 'admin')) && canControlSite(access, row.siteRefId)
  return { ok: true, agent: { id: row.id, hostname: row.hostname, name: row.name, os: row.os, siteId: row.siteRefId }, user: session.user.name ?? session.user.id, mayControl }
}
