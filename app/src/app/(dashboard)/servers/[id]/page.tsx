import { notFound } from 'next/navigation'
import ServerDetailView from './ServerDetailView'
import { getServer } from '@/lib/agentServers'
import { agentGate } from '@/lib/agentAccess'
import { agentDashboard } from '@/lib/agentDashboard'
import { powerOf } from '@/lib/serverPower'

// /servers/<id> — one server that reports through an agent: what it is, what it reports now, its last day.
export const dynamic = 'force-dynamic'

export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // The dashboard is fetched here as well, not only by the page after it loads: drawn on the server, the first
  // paint is already the finished page. Fetched later, the browser showed the page without it first — a spinner
  // or the plain tiles — and then everything below moved when the cards arrived.
  const [server, gate] = await Promise.all([getServer(id), agentGate(id)])
  if (!server) notFound()
  const dash = gate.ok
    ? { ...(await agentDashboard(gate.agent.id, gate.agent.hostname, gate.agent.os)), mayControl: gate.mayControl }
    : null
  const power = gate.ok && gate.mayControl ? await powerOf(gate.agent.id) : null
  return <ServerDetailView initial={server} initialDash={dash} power={power} />
}
