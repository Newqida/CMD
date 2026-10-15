import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole, hashPassword, verifyPassword } from '@/lib/auth'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'

export const dynamic = 'force-dynamic'

const ROLES = ['viewer', 'editor', 'admin'] as const
const LOCALES = ['en', 'ru', 'pl'] as const

// PATCH /api/users/[id]
// An admin may change: role, name, email, locale, password
// Self may change: name, email, locale, password (not role)
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  const session = await getServerSession(authOptions)
  if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const isSelf = session.user.id === params.id
  const isAdmin = session.user.role === 'admin'
  if (!isSelf && !isAdmin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

  const body = await req.json().catch(() => ({}))
  const update: Record<string, unknown> = {}

  if (typeof body.name === 'string') update.name = body.name
  if (typeof body.email === 'string') update.email = body.email || null
  if (typeof body.locale === 'string' && LOCALES.includes(body.locale)) update.locale = body.locale

  // Role — admin only, and the last admin cannot be demoted
  if (typeof body.role === 'string' && ROLES.includes(body.role)) {
    if (!isAdmin) return NextResponse.json({ error: 'Cannot change role' }, { status: 403 })
    if (body.role !== 'admin') {
      const target = await prisma.user.findUnique({ where: { id: params.id } })
      if (target?.role === 'admin') {
        const adminCount = await prisma.user.count({ where: { role: 'admin' } })
        if (adminCount <= 1) {
          return NextResponse.json(
            { error: 'Cannot demote the last admin' },
            { status: 400 },
          )
        }
      }
    }
    update.role = body.role
  }

  // Password change
  if (typeof body.newPassword === 'string' && body.newPassword.length >= 8) {
    // Self must confirm the current password. An admin does not need to.
    if (isSelf && !isAdmin) {
      if (typeof body.currentPassword !== 'string') {
        return NextResponse.json({ error: 'Current password required' }, { status: 400 })
      }
      const target = await prisma.user.findUnique({ where: { id: params.id } })
      if (!target || !verifyPassword(body.currentPassword, target.passwordHash)) {
        return NextResponse.json({ error: 'Current password incorrect' }, { status: 400 })
      }
    }
    update.passwordHash = hashPassword(body.newPassword)
  }

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: 'No changes' }, { status: 400 })
  }

  const updated = await prisma.user.update({
    where: { id: params.id },
    data: update,
    select: { id: true, username: true, email: true, name: true, role: true, locale: true },
  })

  return NextResponse.json({ user: updated })
}

// DELETE /api/users/[id] — admin, not the last admin
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const { session, error } = await requireRole('admin')
  if (error) return error

  const target = await prisma.user.findUnique({ where: { id: params.id } })
  if (!target) return NextResponse.json({ error: 'Not found' }, { status: 404 })

  if (target.role === 'admin') {
    const adminCount = await prisma.user.count({ where: { role: 'admin' } })
    if (adminCount <= 1) {
      return NextResponse.json({ error: 'Cannot delete the last admin' }, { status: 400 })
    }
  }

  if (session?.user?.id === params.id) {
    return NextResponse.json({ error: 'Cannot delete self' }, { status: 400 })
  }

  await prisma.user.delete({ where: { id: params.id } })
  return NextResponse.json({ ok: true })
}
