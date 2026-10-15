import { NextRequest, NextResponse } from 'next/server'
import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const ROLES = ['viewer', 'editor', 'admin'] as const
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

// GET /api/invites — active invites (admin)
export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error

  const invites = await prisma.invite.findMany({
    where: { usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  })

  return NextResponse.json({ invites })
}

// POST /api/invites — create (admin)
// body: { email, role }
export async function POST(req: NextRequest) {
  const { session, error } = await requireRole('admin')
  if (error) return error

  const body = await req.json().catch(() => ({}))
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  const role = typeof body.role === 'string' && ROLES.includes(body.role) ? body.role : 'viewer'

  if (!email || !email.includes('@')) {
    return NextResponse.json({ error: 'Valid email required' }, { status: 400 })
  }

  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) return NextResponse.json({ error: 'User exists' }, { status: 400 })

  const token = randomBytes(24).toString('hex')
  const invite = await prisma.invite.create({
    data: {
      token,
      email,
      role,
      createdBy: session!.user.id,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  })

  return NextResponse.json({ invite })
}
