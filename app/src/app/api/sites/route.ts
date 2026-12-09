import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { accessOf, canSeeSite } from '@/lib/access'
import { adminScope, requireUnlimited } from '@/lib/accessAdmin'
import { listSites, createSite } from '@/lib/sites'

export const dynamic = 'force-dynamic'

// The sites this installation looks after. Everyone signed in sees the list, but only the ones they are
// allowed into: a person limited to one site must not learn the names of the others.
export async function GET() {
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const access = await accessOf(session.user?.id ?? '')
  const sites = (await listSites()).filter((s) => canSeeSite(access, s.id))
  return NextResponse.json({ sites })
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  // a new site is installation-wide, so an admin limited to some sites does not get to add one
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as
    { name?: unknown; slug?: unknown; notes?: unknown; clientId?: unknown } | null
  if (!body || typeof body.name !== 'string') return NextResponse.json({ error: 'name is required' }, { status: 400 })
  const clientId = body.clientId === undefined || body.clientId === null ? null : Number(body.clientId)
  if (clientId !== null && !Number.isSafeInteger(clientId)) return NextResponse.json({ error: 'bad clientId' }, { status: 400 })
  const made = await createSite({
    name: body.name,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    notes: typeof body.notes === 'string' ? body.notes : null,
    clientId,
  })
  if ('error' in made) return NextResponse.json(made, { status: 400 })
  return NextResponse.json({ site: made }, { status: 201 })
}
