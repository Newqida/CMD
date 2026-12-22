import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isInternal, listHosts } from '@/lib/terminal/hosts'
import { consoleTarget } from '@/lib/terminal/console'

// Internal exchange with the cc-terminal bridge (x-cmd-internal header, see lib/terminal/hosts.ts):
//   GET  — list of allowed machines
//   GET ?console=<source id>&user=<user id> — where the console of that switch is, if this person may use it
//   POST — { event: 'start', username, alias, target } → { id }   |   { event: 'end', id }
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  if (!isInternal(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const q = new URL(req.url).searchParams, source = q.get('console')
  if (source !== null) return NextResponse.json(await consoleTarget(source, q.get('user') ?? ''))
  return NextResponse.json({ hosts: (await listHosts()).map(({ alias, host, port, user, keyFile }) => ({ alias, host, port, user, keyFile })) })
}

export async function POST(req: Request) {
  if (!isInternal(req)) return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  const b = await req.json().catch(() => ({})) as { event?: string; id?: number; username?: string; alias?: string; target?: string }
  if (b.event === 'start') {
    const row = await prisma.terminalSession.create({ data: { username: String(b.username ?? '?').slice(0, 64), alias: String(b.alias ?? '').slice(0, 64), target: String(b.target ?? '').slice(0, 128) } })
    return NextResponse.json({ id: row.id })
  }
  if (b.event === 'end' && Number.isInteger(b.id)) {
    await prisma.terminalSession.updateMany({ where: { id: b.id, endedAt: null }, data: { endedAt: new Date() } })
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'bad event' }, { status: 400 })
}
