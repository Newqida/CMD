import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf, canControlSite, canSeeSite } from '@/lib/access'
import { logger } from '@/lib/logger'
import { readSource } from '@/lib/sourceStore'
import { askTask, cutsOff, takesTasks, validPort } from '@/lib/sourceTasks'
import { switchSource } from '@/lib/switchPage'

// POST /api/switches/<source id>/ports { index, admin?, alias?, vlan?, poe? } — one port of a switch changed: on or off,
// its name, the untagged VLAN, power over Ethernet. It is written down here and carried out by the collector that reads
// the switch (lib/sourceTasks.ts, agent/switchset.go). Admin with control of that site only; audited.
export const dynamic = 'force-dynamic'

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const src = await switchSource((await params).id)
  const access = await accessOf(session.user?.id ?? '')
  if (!src || !canSeeSite(access, src.siteId)) return NextResponse.json({ error: 'not found' }, { status: 404 })
  if (!canControlSite(access, src.siteId)) return NextResponse.json({ error: 'you may look at this switch but not act on it' }, { status: 403 })
  if (!src.canWrite) return NextResponse.json({ error: 'read-only' }, { status: 409 })
  if (!takesTasks(src.collector.version)) return NextResponse.json({ error: 'collector-old' }, { status: 409 })
  const body = await req.json().catch(() => null) as { index?: unknown } | null
  const port = (await readSource(src.id))?.switch?.ports.find((p) => p.index === body?.index)
  const ask = validPort(body, port)
  if (!port || !ask) return NextResponse.json({ error: 'nothing to change, or a value a port cannot have' }, { status: 400 })
  if (cutsOff(ask, port)) return NextResponse.json({ error: 'own-port' }, { status: 409 })
  const user = session.user?.name ?? session.user?.id ?? 'admin'
  const task = await askTask(src.id, 'port', ask, user, port.index)
  logger.warn({ audit: 'switch-port', user, switch: src.name || src.address, port: port.name || port.index, ...ask }, 'switch port change asked for')
  return NextResponse.json({ task })
}
