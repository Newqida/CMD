import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireSiteControl } from '@/lib/accessAdmin'
import { canSeeSite } from '@/lib/access'
import { listConnections, createConnection } from '@/lib/connections'
import type { SecretFields } from '@/lib/secretBox'

export const dynamic = 'force-dynamic'

// Connections carry the keys to a site's platform, so only an admin may look at them — and even then the
// answer says whether a secret is stored, never what it is.
export async function GET(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const site = new URL(req.url).searchParams.get('site')
  const siteId = site === null ? undefined : Number(site)
  if (siteId !== undefined && !Number.isSafeInteger(siteId)) return NextResponse.json({ error: 'bad site' }, { status: 400 })
  // an admin limited to some sites must not even see the addresses of the others
  const { access } = await adminScope(session.user?.id ?? '')
  const rows = (await listConnections(siteId)).filter((c) => canSeeSite(access, c.siteId))
  return NextResponse.json({ connections: rows })
}

const fields = (v: unknown): SecretFields | undefined => {
  if (v === undefined || v === null || typeof v !== 'object' || Array.isArray(v)) return undefined
  const out: SecretFields = {}
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (typeof val === 'string' && k.length <= 40 && val.length <= 500) out[k] = val
  }
  return out
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!b || typeof b.kind !== 'string' || typeof b.url !== 'string' || !Number.isSafeInteger(b.siteId)) {
    return NextResponse.json({ error: 'siteId, kind and url are required' }, { status: 400 })
  }
  const denied = requireSiteControl(await adminScope(session.user?.id ?? ''), b.siteId as number)
  if (denied) return denied
  const made = await createConnection({
    siteId: b.siteId as number,
    kind: b.kind,
    name: typeof b.name === 'string' ? b.name : b.kind,
    url: b.url,
    options: (b.options ?? null) as Record<string, unknown> | null,
    secrets: fields(b.secrets),
  })
  if ('error' in made) return NextResponse.json(made, { status: 400 })
  return NextResponse.json({ connection: made }, { status: 201 })
}
