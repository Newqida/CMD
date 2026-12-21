import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { agentHubUrl } from '@/lib/hubUrl'
import { hubAddress, vpnReady } from '@/lib/vpn'

// GET /api/agents/endpoints — the addresses a server could dial to reach this hub, so that the command an
// admin copies out of Settings → Agents is addressed to the server rather than to the browser.
//
// The browser's own origin is the obvious candidate and the form adds it by itself; it is also the wrong
// one for every server that is not on this network, which is how an invitation gets burned on a command
// that could never have worked. The hub knows better than the address bar does: what it was installed to
// be opened at, where its agents' listener is, and — when the tunnel is up — what it is called inside it.
//
// Nothing secret is here: these are addresses, and the invitation is the secret. Admin all the same, since
// the whole page is.
export const dynamic = 'force-dynamic'

/** `kind` names the road, and the form turns it into a line of explanation in the reader's language. */
export type EndpointKind = 'site' | 'agents' | 'tunnel'

export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error

  const endpoints: { url: string; kind: EndpointKind }[] = []
  const add = (raw: string | undefined, kind: EndpointKind) => {
    const url = (raw ?? '').trim().replace(/\/+$/, '')
    if (!url || !/^https?:\/\//.test(url)) return
    if (endpoints.some((e) => e.url === url)) return
    endpoints.push({ url, kind })
  }

  add(agentHubUrl(), 'site')
  add(process.env.CMD_AGENT_URL, 'agents')
  // Only when a peer would actually be issued: an address inside a tunnel that is not up is an invitation
  // to a server that will never hand-shake.
  if (vpnReady()) add(`http://${hubAddress()}:${process.env.CMD_PORT ?? '48000'}`, 'tunnel')

  return NextResponse.json({ endpoints })
}
