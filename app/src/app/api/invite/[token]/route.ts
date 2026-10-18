import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { hashPassword } from '@/lib/auth'
import { cleanDisplayName } from '@/lib/displayName'

export const dynamic = 'force-dynamic'

// GET /api/invite/[token] — public — returns invite info for the UI
export async function GET(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params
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
export async function POST(req: NextRequest, props: { params: Promise<{ token: string }> }) {
  const params = await props.params
  const invite = await prisma.invite.findUnique({ where: { token: params.token } })
  if (!invite || invite.usedAt || invite.expiresAt < new Date()) {
    return NextResponse.json({ error: 'Invite invalid or expired' }, { status: 404 })
  }

  const body = await req.json().catch(() => ({}))
  const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
  const password = typeof body.password === 'string' ? body.password : ''
  // name is optional; empty — the username is shown
  const name = body.name === undefined || (typeof body.name === 'string' && body.name.trim() === '') ? '' : cleanDisplayName(body.name)
  if (name === null) return NextResponse.json({ error: 'Name: 1-64 characters' }, { status: 400 })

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

  // The invite is claimed and the account created in one transaction: two parallel accepts of the same
  // link cannot both pass the usedAt check above and create two accounts.
  const user = await prisma.$transaction(async (tx) => {
    const claimed = await tx.invite.updateMany({
      where: { id: invite.id, usedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    })
    if (claimed.count !== 1) return null
    const u = await tx.user.create({
      data: {
        username,
        email: invite.email,
        name: name || username,
        passwordHash: hashPassword(password),
        role: invite.role,
        invitedBy: invite.createdBy,
      },
    })
    await tx.invite.update({ where: { id: invite.id }, data: { usedByUser: u.id } })
    return u
  })
  if (!user) return NextResponse.json({ error: 'Invite invalid or expired' }, { status: 404 })

  return NextResponse.json({ ok: true, username: user.username })
}
