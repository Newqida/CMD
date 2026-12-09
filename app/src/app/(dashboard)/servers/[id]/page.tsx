import { notFound } from 'next/navigation'
import ServerDetailView from './ServerDetailView'
import { getServer } from '@/lib/agentServers'

// /servers/<id> — one server that reports through an agent: what it is, what it reports now, its last day.
export const dynamic = 'force-dynamic'

export default async function ServerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const server = await getServer(id)
  if (!server) notFound()
  return <ServerDetailView initial={server} />
}
