import { notFound } from 'next/navigation'
import { agentGate } from '@/lib/agentAccess'
import GuestDetailView from '../../../../infrastructure/[vmid]/GuestDetailView'

// /servers/<id>/guests/<vmid> — a CT or VM of an agent's Proxmox, on the same page /infrastructure/<vmid> is
// for this installation's own guests. Data — GET /api/servers/<id>/guests/<vmid>.
export const dynamic = 'force-dynamic'

export default async function AgentGuestPage(props: { params: Promise<{ id: string; vmid: string }> }) {
  const { id, vmid } = await props.params
  const gate = await agentGate(id)
  if (!gate.ok) notFound()
  const n = Number(vmid)
  if (!Number.isInteger(n) || n < 100) notFound()
  return <GuestDetailView vmid={n} remote={{ serverId: id, serverName: gate.agent.name?.trim() || gate.agent.hostname, mayControl: gate.mayControl }} />
}
