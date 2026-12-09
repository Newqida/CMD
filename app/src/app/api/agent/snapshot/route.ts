import { NextRequest, NextResponse } from 'next/server'
import { mkdir, writeFile } from 'fs/promises'
import { join } from 'path'
import { logger } from '@/lib/logger'
import { normalizeSnapshot, SNAPSHOTS_DIR } from '@/lib/registry/snapshot'
import { agentByToken, touchAgent, callerIp, recordCollectedHost } from '@/lib/agents'

// POST /api/agent/snapshot — an inventory snapshot from the agent (Bearer its own token): the chassis from
// dmidecode, physical interfaces with MACs, disks with serials and SMART health. Only the latest snapshot per
// host is kept (/backups/snapshots/<host>.json) and read by discovery (lib/registry/discovery.ts).
//
// A collector may also send snapshots of other machines of its site (an old Windows read over WMI, anything
// nothing may be installed on); every other agent may only speak for itself.
// The answer carries the agent's configuration — that is the only channel back, and it holds no commands.
export const dynamic = 'force-dynamic'

const DEFAULT_INTERVAL_SEC = 3600

export async function POST(req: NextRequest) {
  const bearer = (req.headers.get('authorization') ?? '').match(/^Bearer\s+(.+)$/)?.[1]
  const agent = bearer ? await agentByToken(bearer) : null
  if (!agent) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const body = await req.json().catch(() => null)
  const snap = normalizeSnapshot(body)
  if (!snap) return NextResponse.json({ error: 'expected a version 5 snapshot with host.hostname and capturedAt' }, { status: 400 })
  // An agent speaks for itself, whatever the body says. The exception is a collector, and only because an
  // admin made it one: it reports the machines of its site that cannot report themselves — an old Windows,
  // something nothing may be installed on. Such a host gets a row of its own, attributed to this collector.
  const forSelf = snap.host.hostname === agent.hostname
  if (!forSelf && !agent.isCollector) {
    logger.warn({ audit: 'agent-snapshot', agent: agent.id, claimed: snap.host.hostname }, 'snapshot hostname does not match the agent')
    return NextResponse.json({ error: 'hostname does not match this agent' }, { status: 403 })
  }
  if (!forSelf) {
    const host = await recordCollectedHost({
      collector: { id: agent.id, site: agent.site, siteRefId: agent.siteRefId },
      hostname: snap.host.hostname,
      os: snap.host.os,
      version: snap.agent?.version,
    })
    if ('ok' in host) {
      logger.warn(
        { audit: 'agent-snapshot', agent: agent.id, claimed: snap.host.hostname, reason: host.reason },
        'collected host refused',
      )
      const status = host.reason === 'own-agent' ? 409 : 400
      const error = host.reason === 'own-agent' ? 'that host reports for itself' : 'bad hostname'
      return NextResponse.json({ error }, { status })
    }
  }

  const interval = Number(process.env.CMD_AGENT_INTERVAL_SEC) || DEFAULT_INTERVAL_SEC
  try {
    await mkdir(SNAPSHOTS_DIR, { recursive: true })
    const json = JSON.stringify(snap)
    await writeFile(join(SNAPSHOTS_DIR, `${snap.host.hostname}.json`), json, 'utf-8')
    await touchAgent(agent.id, { version: snap.agent?.version, ip: callerIp(req.headers) })
    return NextResponse.json({
      ok: true,
      hostname: snap.host.hostname,
      collected: !forSelf,
      bytes: json.length,
      config: { snapshotIntervalSec: interval },
    })
  } catch (e) {
    logger.warn({ audit: 'agent-snapshot', agent: agent.id, error: (e as Error).message }, 'snapshot write failed')
    return NextResponse.json({ error: 'write failed' }, { status: 500 })
  }
}
