import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { adminScope, requireUnlimited } from '@/lib/accessAdmin'
import { listClients, createClient } from '@/lib/clients'

export const dynamic = 'force-dynamic'

// Clients — who the sites belong to. The list is for admins alone: a client's name says which sites exist
// and whose they are, which is more than a viewer limited to one site should learn.
export async function GET() {
  const { session, error } = await requireRole('admin')
  if (error) return error
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  return NextResponse.json({ clients: await listClients() })
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  // a client spans sites, so adding one is installation-wide, like adding a site
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as { name?: unknown; slug?: unknown; notes?: unknown } | null
  if (!body || typeof body.name !== 'string') return NextResponse.json({ error: 'name is required' }, { status: 400 })
  const made = await createClient({
    name: body.name,
    slug: typeof body.slug === 'string' ? body.slug : undefined,
    notes: typeof body.notes === 'string' ? body.notes : null,
  })
  if ('error' in made) return NextResponse.json(made, { status: 400 })
  return NextResponse.json({ client: made }, { status: 201 })
}
