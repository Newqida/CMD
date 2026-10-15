import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// GET /api/users — list all users (admin-only)
export async function GET() {
  const { error } = await requireRole('admin')
  if (error) return error

  const users = await prisma.user.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      username: true,
      email: true,
      name: true,
      role: true,
      locale: true,
      createdAt: true,
      updatedAt: true,
      lastLoginAt: true,
      invitedBy: true,
    },
  })

  return NextResponse.json({ users })
}
