import { NextRequest, NextResponse } from 'next/server'
import { mkdir } from 'fs/promises'
import { writeWhole } from '@/lib/wholeFile'
import { join } from 'path'
import { logger } from '@/lib/logger'
import { touchAgent, callerIp } from '@/lib/agents'
import { authenticateAgent } from '@/lib/agentAuth'
import { DEVICE_REPORTS_DIR, normalizeDevices } from '@/lib/registry/deviceReport'

// POST /api/agent/devices — what a collector saw at its site that is not a server: a BMC over Redfish, a
// switch, a UPS or a PDU over SNMP. Bearer the agent's own token, and only from an agent an admin made a
// collector — the same rule as a snapshot of another machine.
//
// The latest report per collector is kept (/backups/snapshots/devices/<agent>.json) and read by the
// registry's discovery, which proposes the devices that are not recorded yet. The answer carries no command.
export const dynamic = 'force-dynamic'

const MAX_BYTES = 256 * 1024

export async function POST(req: NextRequest) {
  const auth = await authenticateAgent(req.headers)
  if (!auth.ok) {
    logger.warn({ audit: 'agent-devices', ip: callerIp(req.headers), reason: auth.reason }, 'device report refused')
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const agent = auth.agent
  if (!agent.isCollector) {
    logger.warn({ audit: 'agent-devices', agent: agent.id }, 'device report from an agent that is not a collector')
    return NextResponse.json({ error: 'this agent is not a collector' }, { status: 403 })
  }

  const body = (await req.json().catch(() => null)) as { devices?: unknown } | null
  const devices = normalizeDevices(body?.devices)
  if (!devices) return NextResponse.json({ error: 'expected { devices: [...] }' }, { status: 400 })

  // the collector and the site are taken from the token, never from the body: a collector reports what it
  // saw, and where it stands is the hub's own knowledge
  const report = {
    capturedAt: new Date().toISOString(),
    collector: agent.id,
    siteId: agent.siteRefId,
    devices,
  }
  const json = JSON.stringify(report)
  if (json.length > MAX_BYTES) return NextResponse.json({ error: 'report too large' }, { status: 413 })

  try {
    await mkdir(DEVICE_REPORTS_DIR, { recursive: true })
    await writeWhole(join(DEVICE_REPORTS_DIR, `${agent.id}.json`), json)
    await touchAgent(agent.id, { ip: callerIp(req.headers) })
    return NextResponse.json({ ok: true, devices: devices.length })
  } catch (e) {
    logger.warn({ audit: 'agent-devices', agent: agent.id, error: (e as Error).message }, 'device report write failed')
    return NextResponse.json({ error: 'write failed' }, { status: 500 })
  }
}
