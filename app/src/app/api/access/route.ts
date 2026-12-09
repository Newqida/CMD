import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { adminScope, requireUnlimited } from '@/lib/accessAdmin'

export const dynamic = 'force-dynamic'

const GRANT = { id: true, userId: true, siteId: true, deviceId: true, control: true } as const

// Who may see and do what, beyond their role. Only an admin reads or changes this, because it is the list of
// who can reach which customer's iron.
//
// A person with no rows here is unrestricted — that is the state every installation starts in and most stay in.

export async function GET(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  // an admin who is limited themselves must not be able to widen anyone's access, their own least of all
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const user = new URL(req.url).searchParams.get('user')
  const rows = await prisma.userAccess.findMany({
    where: user ? { userId: user } : {},
    select: { id: true, userId: true, siteId: true, deviceId: true, control: true },
    orderBy: [{ userId: 'asc' }, { siteId: 'asc' }, { deviceId: 'asc' }],
  })
  return NextResponse.json({ access: rows })
}

export async function POST(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  // an admin who is limited themselves must not be able to widen anyone's access, their own least of all
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!b || typeof b.userId !== 'string') return NextResponse.json({ error: 'userId is required' }, { status: 400 })
  const siteId = b.siteId === null || b.siteId === undefined ? null : Number(b.siteId)
  const deviceId = b.deviceId === null || b.deviceId === undefined ? null : Number(b.deviceId)
  if (siteId !== null && !Number.isSafeInteger(siteId)) return NextResponse.json({ error: 'bad siteId' }, { status: 400 })
  if (deviceId !== null && !Number.isSafeInteger(deviceId)) return NextResponse.json({ error: 'bad deviceId' }, { status: 400 })
  if (siteId === null && deviceId === null) return NextResponse.json({ error: 'a grant names a site or a device' }, { status: 400 })
  if (!(await prisma.user.findUnique({ where: { id: b.userId }, select: { id: true } }))) {
    return NextResponse.json({ error: 'no such user' }, { status: 404 })
  }
  const control = b.control === true
  // the unique index has nullable columns, which Prisma cannot address in an upsert — so look, then write
  const existing = await prisma.userAccess.findFirst({ where: { userId: b.userId, siteId, deviceId }, select: { id: true } })
  const row = existing
    ? await prisma.userAccess.update({ where: { id: existing.id }, data: { control }, select: GRANT })
    : await prisma.userAccess.create({ data: { userId: b.userId, siteId, deviceId, control }, select: GRANT })
  return NextResponse.json({ grant: row }, { status: 201 })
}

export async function DELETE(req: Request) {
  const { session, error } = await requireRole('admin')
  if (error) return error
  // an admin who is limited themselves must not be able to widen anyone's access, their own least of all
  const denied = requireUnlimited(await adminScope(session.user?.id ?? ''))
  if (denied) return denied
  const id = Number(new URL(req.url).searchParams.get('id'))
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: 'bad id' }, { status: 400 })
  const r = await prisma.userAccess.deleteMany({ where: { id } })
  return r.count > 0 ? NextResponse.json({ ok: true }) : NextResponse.json({ error: 'no such grant' }, { status: 404 })
}
