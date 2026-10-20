import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { logger } from '@/lib/logger'
import { get } from '@/lib/collect/store'
import type { HardwareSnapshot } from '@/lib/collect/collectors/hardware'
import { readPorts, setPort, switchWriteEnabled, readVlans, setPortVlans } from '@/lib/switchControl'

// GET  /api/switch/ports?count=26 — any signed-in user: every port with its name, on/off, link and speed, what is connected
//      (from the switch metrics) and its VLANs (untagged + tagged), plus the switch's VLAN list.
// POST /api/switch/ports {port, name?, enabled?, untagged?, tagged?} — admin: rename (ifAlias), switch on/off
//      (ifAdminStatus) or set the port's VLANs (Q-BRIDGE-MIB). Every change goes to the audit log.
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const { error } = await requireRole('viewer')
  if (error) return error
  if (!switchWriteEnabled()) return NextResponse.json({ configured: false, ports: [] })
  const count = Number(new URL(req.url).searchParams.get('count')) || 24
  try {
    const hw = get<HardwareSnapshot>('normal.hardware')?.data
    const live = new Map((hw?.switches?.[0]?.ports ?? []).map(p => [p.port, p]))
    const names = hw?.peerNames ?? {}
    const vlans = await readVlans().catch(() => [])
    const ports = (await readPorts(count)).map(p => {
      const l = live.get(p.port)
      return {
        ...p,
        up: l?.up ?? null, speedMbps: l?.speedMbps ?? null, rxBps: l?.rxBps ?? null, txBps: l?.txBps ?? null,
        connected: (l?.devices ?? []).map(d => d.known ? names[d.known] ?? d.known : d.name || d.vendor || d.mac).slice(0, 4),
        untagged: vlans.find(v => v.untagged.includes(p.port))?.id ?? null,
        tagged: vlans.filter(v => v.members.includes(p.port) && !v.untagged.includes(p.port)).map(v => v.id),
      }
    })
    return NextResponse.json({ configured: true, ports, vlans: vlans.map(v => ({ id: v.id, name: v.name })) })
  } catch (e) {
    return NextResponse.json({ configured: true, ports: [], error: (e as Error).message }, { status: 502 })
  }
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const body = await req.json().catch(() => null) as { port?: unknown; name?: unknown; enabled?: unknown; untagged?: unknown; tagged?: unknown } | null
  const port = Number(body?.port)
  const user = session.user?.name ?? '?'
  const vlanChange = body && ('untagged' in body || 'tagged' in body)
  try {
    if (vlanChange) {
      const untagged = body.untagged === null || body.untagged === undefined ? null : Number(body.untagged)
      const tagged = Array.isArray(body.tagged) ? body.tagged.map(Number) : []
      if (tagged.length > 64) throw new Error('bad vlan')
      await setPortVlans(port, untagged, tagged)
      logger.warn({ audit: 'switch-vlan', user, port, untagged, tagged }, 'switch port vlans changed')
    } else {
      const change: { name?: string; enabled?: boolean } = {}
      if (typeof body?.name === 'string') change.name = body.name
      if (typeof body?.enabled === 'boolean') change.enabled = body.enabled
      await setPort(port, change)
      logger.warn({ audit: 'switch-port', user, port, change }, 'switch port changed')
    }
  } catch (e) {
    const msg = (e as Error).message
    logger.warn({ audit: vlanChange ? 'switch-vlan' : 'switch-port', user, port, error: msg }, 'switch change failed')
    return NextResponse.json({ error: msg }, { status: msg === 'not configured' ? 503 : /bad|exist|nothing|cannot/.test(msg) ? 400 : 502 })
  }
  return NextResponse.json({ ok: true })
}
