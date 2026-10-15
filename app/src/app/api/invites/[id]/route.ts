import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRole } from '@/lib/auth'

export const dynamic = 'force-dynamic'

// DELETE /api/invites/[id] — revoke (admin)
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const { error } = await requireRole('admin')
  if (error) return error

  await prisma.invite.delete({ where: { id: params.id } }).catch(() => null)
  return NextResponse.json({ ok: true })
}
