import { NextResponse } from 'next/server'
import axios from 'axios'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { connectionById } from '@/lib/connections'

// POST /api/connections/<id>/check — does this address actually answer?
//
// Someone who has just added a new site's Prometheus needs to know whether it works before they trust an
// empty chart. The check is read-only: one short GET to a harmless path of that kind of service.
export const dynamic = 'force-dynamic'

const PROBE: Record<string, string> = {
  // answers that stay small however large the site is: `up` lists every target, and past a kilobyte (below) a
  // Prometheus that works was called one that does not answer
  prometheus: '/api/v1/query?query=vector(1)',
  loki: '/ready',
  alertmanager: '/-/ready',
  proxmox: '/api2/json/version',
}

const TIMEOUT_MS = 6000

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const id = Number((await ctx.params).id)
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'bad id' }, { status: 400 })

  const c = await connectionById(id)
  if (!c) return NextResponse.json({ error: 'no such connection' }, { status: 404 })
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), c.siteId)
  if (denied) return denied

  const token = c.secrets.token ?? c.secrets.tokenSecret
  const headers: Record<string, string> = {}
  if (token) {
    // Proxmox has its own scheme; everything else here takes a bearer token
    headers.Authorization = c.kind === 'proxmox'
      ? `PVEAPIToken=${c.secrets.tokenId ?? ''}=${token}`
      : `Bearer ${token}`
  }

  try {
    const res = await axios.get(c.url.replace(/\/+$/, '') + (PROBE[c.kind] ?? '/'), {
      timeout: TIMEOUT_MS, headers, validateStatus: () => true,
      // no redirects: the answer must say something about the address that was stored, not about wherever
      // it chose to send us, and a redirect is a way to probe addresses that were never entered here
      maxRedirects: 0,
      // the body is never read, so a wrong address cannot be turned into a window on an internal service
      responseType: 'text', maxContentLength: 1024,
    })
    const ok = res.status >= 200 && res.status < 400
    return NextResponse.json({ ok, status: res.status })
  } catch (err) {
    // the message says what went wrong (refused, timed out, bad name) and carries no secret
    return NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : 'failed' })
  }
}
