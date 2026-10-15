import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { hashPassword } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/invite/[token] — public — вернуть info про invite для UI
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const invite = await prisma.invite.findUnique({ where: { token: params.token } })
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) {
    return NextResponse.json({ error: 'Invite invalid or expired' }, { status: 404 })
  }
  return NextResponse.json({
    email: invite.email,
    role: invite.role,
    expiresAt: invite.expiresAt,
  })
}

// POST /api/invite/[token] — accept
// body: { username, password, name? }
export async function POST(req: NextRequest, { params }: { params: { token: string } }) {
  const invite = await prisma.invite.findUnique({ where: { token: params.token } })
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) {
    return NextResponse.json({ error: 'Invite invalid or expired' }, { status: 404 })
  }

  const body = await req.json().catch(() => ({}))
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  const name = typeof body.name === 'string' ? body.name.trim() : ''

  if (!username || !/^[a-z][a-z0-9_-]{2,31}$/.test(username)) {
    return NextResponse.json(
      { error: 'Username: 3-32 chars, lowercase, start with letter' },
      { status: 400 },
    )
  }
  if (password.length < 8) {
    return NextResponse.json({ error: 'Password must be at least 8 chars' }, { status: 400 })
  }

  const existing = await prisma.user.findFirst({
    where: { OR: [{ username }, { email: invite.email }] },
  })
  if (existing) return NextResponse.json({ error: 'Username or email taken' }, { status: 400 })

  const user = await prisma.user.create({
    data: {
      username,
      email: invite.email,
      name: name || username,
      passwordHash: hashPassword(password),
      role: invite.role,
      invitedBy: invite.createdBy,
    },
  })

  await prisma.invite.update({
    where: { id: invite.id },
    data: { usedAt: new Date(), usedByUser: user.id },
  })

  return NextResponse.json({ ok: true, username: user.username })
}
