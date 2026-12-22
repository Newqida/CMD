import { NextRequest, NextResponse } from 'next/server'
import { hasRole, requireRole } from '@/lib/auth'
import { accessOf, canControlSite, canSeeSite } from '@/lib/access'
import { isTempRange } from '@/lib/collect/diskTempHistory'
import { switchPage, switchSource, switchTraffic } from '@/lib/switchPage'

// GET /api/switches/<source id> — a switch a site's collector reads: its ports now.
// GET /api/switches/<source id>?range=1h[&port=<ifindex>] — its traffic, or one port's, over time.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const src = await switchSource((await params).id)
  // one that may not be seen answers like one that does not exist
  const access = await accessOf(session.user?.id ?? '')
  if (!src || !canSeeSite(access, src.siteId)) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const range = req.nextUrl.searchParams.get('range')
  const mayControl = Boolean(session.user?.role && hasRole(session.user.role, 'admin')) && canControlSite(access, src.siteId)
  if (range === null) return NextResponse.json(await switchPage(src, mayControl), { headers: { 'Cache-Control': 'no-store' } })
  if (!isTempRange(range)) return NextResponse.json({ error: 'invalid range' }, { status: 400 })
  const port = req.nextUrl.searchParams.get('port')
  if (port !== null && !/^\d{1,10}$/.test(port)) return NextResponse.json({ error: 'invalid port' }, { status: 400 })
  try {
    return NextResponse.json({ data: await switchTraffic(src.id, range, port === null ? null : Number(port)) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: 'the metric store does not answer' }, { status: 502 })
  }
}
