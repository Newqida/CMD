import ServersView from './ServersView'
import { listServers } from '@/lib/agentServers'

// /servers — every server that reports through an agent, grouped by location. On a site with no
// virtualisation platform of its own this is also what the dashboard shows.
export const dynamic = 'force-dynamic'

export default async function ServersPage() {
  return <ServersView initial={await listServers()} />
}
