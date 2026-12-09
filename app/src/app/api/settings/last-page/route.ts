import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions, requireRole } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

// Where this person was last time. Personal: every user has their own, and it is never read for anyone else.
// Only a path inside CMD is kept — never a full URL, so what comes back can only send the browser to our own page.
export const dynamic = 'force-dynamic'

const KEY = 'nav.lastPage'
const MAX = 200

/** A path we are willing to store and to jump to: inside this site, not a protocol-relative "//elsewhere". */
function safePath(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const p = v.trim()
  if (!p.startsWith('/') || p.startsWith('//') || p.length > MAX) return null
  if (/\s/.test(p)) return null
  return p
}

export async function GET() {
  const session = await getServerSession(authOptions)
  const userId = session?.user?.id
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const row = await prisma.userSetting.findUnique({ where: { userId_key: { userId, key: KEY } }, select: { value: true } })
  return NextResponse.json({ path: row ? safePath(row.value) : null })
}

export async function PUT(req: Request) {
  // anyone signed in may remember their own page; the row is keyed by the caller, so nobody writes another's
  const { session, error } = await requireRole('viewer')
  if (error) return error
  const userId = session.user?.id
  if (!userId) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  let body: { path?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'expected a JSON body' }, { status: 400 })
  }
  const path = safePath(body.path)
  if (!path) return NextResponse.json({ error: 'path must be a path inside this site' }, { status: 400 })
  await prisma.userSetting.upsert({
    where: { userId_key: { userId, key: KEY } },
    create: { userId, key: KEY, value: path },
    update: { value: path },
  })
  return NextResponse.json({ ok: true })
}
